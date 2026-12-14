import {computed, ref, watch} from 'vue'
import {bound, choosing, project} from '../host'
import {t} from '../preferences'

const choices=['ideal','loading','empty','error','stress'] as const
export type State=typeof choices[number]
export type Link={status:'connected';previewId:string;port:number;pages:{id:string;states:State[]}[]}
export type Screen={status:'opening'|'loaded'|'mounted'|'closed';pageId:string;selection?:null|{slot:string|null;seq:number}}
export const names=computed<Record<State,string>>(()=>({
  ideal:t('正常','Ideal'),loading:t('加载','Loading'),empty:t('空态','Empty'),error:t('异常','Error'),stress:t('长文本','Long text')
}))

export const request=<T,>(op:'connect'|'open'|'read'|'close',payload:Record<string,unknown>)=>
  bound<T>('project_preview',{op,payload})
export function usePreviewSession(read: (run: number) => void) {
  const owner = project.value?.id
  let timer: number | undefined
  let pending: number | undefined
  function stop() {
    window.clearTimeout(timer)
    pending = undefined
  }
  function resume() {
    if (pending === undefined || choosing.value || project.value?.id !== owner) return
    const run = pending
    stop()
    read(run)
  }
  function schedule(run: number) {
    stop()
    pending = run
    if (!choosing.value) timer = window.setTimeout(resume, 2300)
  }
  watch(choosing, active => {
    if (active) window.clearTimeout(timer)
    else resume()
  })
  async function release(id: string | undefined) {
    if (!id) return
    // Outlive component teardown during the picker. A successful switch closes the old session natively.
    if (choosing.value) await Promise.resolve()
    if (choosing.value) await new Promise<void>(done => watch(choosing, () => done(), {once:true}))
    if (project.value?.id === owner) await request('close', {previewId:id}).catch(() => {})
  }
  return {schedule, stop, release}
}

export function validLink(result:Link,port:number) {
  return result.status==='connected' && !!result.previewId && result.port===port &&
    Array.isArray(result.pages) && result.pages.every(page=>project.value?.pages.some(p=>p.id===page.id)
      && Array.isArray(page.states) && page.states.every(s=>choices.includes(s)))
}

export function usePort() {
  const port=ref('')
  // Keep the exact typed value: truncating even a single digit can target another service.
  const portValid=computed(()=>/^[1-9]\d{3,4}$/.test(port.value) && +port.value>=1024 && +port.value<=65535)
  const portBlurred=ref(false)
  const portError=computed(()=>!!port.value && !portValid.value && (portBlurred.value || port.value.length>=4 || /\D/.test(port.value)))
  return {port,portValid,portBlurred,portError}
}

export const labels=computed(()=>({
  idle:t('尚未打开页面','No page open'),
  opening:t('等待预览窗口','Opening preview'),
  loaded:t('页面已载入，尚未确认挂载','Loaded, awaiting mount'),
  mounted:t('已确认页面挂载','Page mounted'),
  closed:t('预览窗口已关闭','Preview window closed'),
}))

export function connectionError(error: unknown) {
  return String(error).includes('INVALID_SESSION') ?
    t('预览会话已失效，请重新连接。','Preview session expired. Connect again.') :
    t('无法验证预览。请检查端口、项目版本和预览适配器。','Could not verify the preview. Check the port, project version and adapter.')
}
