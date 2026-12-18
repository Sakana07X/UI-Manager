import {computed, effectScope, onScopeDispose, ref, shallowRef, watch} from 'vue'
import {useRoute} from 'vue-router'
import {native,project,pageId,selectedPage,choosing} from '../host'
import {t} from '../preferences'
import {connectionError,request,usePort,usePreviewSession,validLink,type State,type Link,type Screen} from './previewLink'

const fields=usePort()
const {port,portValid,portBlurred}=fields
const viewport=ref('desktop')
const live=ref(false)
const link=shallowRef<Link>()
const state=ref<State|''>('')
const active=ref<'opening'|'loaded'|'mounted'|'closed'|'idle'>('idle')
const captured=shallowRef<{page:string;viewport:string;state:State|''}>()
const busy=ref(false)
const warning=ref('')
const suggestion=shallowRef<Screen['selection']>()
const offered=computed(()=>link.value?.pages.find(page=>page.id===pageId.value))
const outdated=computed(()=>captured.value && (captured.value.page!==pageId.value ||
  captured.value.viewport!==viewport.value || captured.value.state!==state.value))
let generation=0
let latest=-1
let closing=false
let session:ReturnType<typeof usePreviewSession> & {owner?:string}
function pause(){
  generation++
  session.stop()
  busy.value=false
  latest=-1
  suggestion.value=undefined
}
function clear(){
  pause()
  closing=false
  link.value=undefined
  state.value=''
  active.value='idle'
  captured.value=undefined
}
function reset(){
  const id=closing ? undefined : link.value?.previewId
  clear()
  release(id)
}
function failed(error:unknown){
  const cancelled=String(error).includes('cancelled')
  warning.value=cancelled?t('连接已取消。','Connection cancelled.'):connectionError(error)
  if(!cancelled)reset()
}
async function connect(){
  if(!native || !selectedPage.value || selectedPage.value.imported || link.value || busy.value || choosing.value || !portValid.value)return
  const run=++generation
  busy.value=true
  warning.value=''
  try{
    const result=await request<Link>('connect',{port:+port.value})
    if(generation!==run){ release(result.previewId);return }
    if(!validLink(result,+port.value)){
      release(result.previewId)
      throw Error('INVALID_SESSION')
    }
    link.value=result
  }catch(error){if(run===generation)failed(error)}
  finally{if(run===generation)busy.value=false}
}
async function disconnect(){
  if(!link.value || busy.value || choosing.value)return
  pause()
  const run=generation
  closing=true
  busy.value=true
  try{
    const result=await request<{status:string}>('close',{previewId:link.value.previewId})
    if(run!==generation)return
    if(result.status!=='closed')throw Error('INVALID_SESSION')
    clear()
    warning.value=''
  }catch{
    if(run!==generation)return
    clear()
    warning.value=t('无法确认预览窗口已关闭，请检查窗口。','Could not confirm closure. Check the preview window.')
  }finally{if(run===generation)busy.value=false}
}
function received(screen:Screen,run:number){
  if(run!==generation)return
  if(screen.status==='closed'){
    active.value='closed'
    suggestion.value=undefined
    captured.value=undefined
    return
  }
  if(screen.pageId!==captured.value?.page || !['opening','loaded','mounted'].includes(screen.status))throw Error('INVALID_SESSION')
  active.value=screen.status
  const selected=screen.selection
  if(screen.status==='mounted' && selected && Number.isSafeInteger(selected.seq) && selected.seq>latest){
    latest=selected.seq
    suggestion.value=!outdated.value && selected.slot ? selected : undefined
  }
  session.schedule(run)
}
async function read(run:number){
  if(run!==generation || !link.value)return
  try{
    received(await request<Screen>('read',{previewId:link.value.previewId}),run)
  }catch(error){if(run===generation)failed(error)}
}
async function open(device:string){
  if(!link.value || busy.value || !offered.value || choosing.value || !['desktop','phone','tablet'].includes(device))return
  if(state.value && !offered.value.states.includes(state.value))return
  pause()
  const run=generation
  warning.value=''
  busy.value=true
  captured.value={page:pageId.value,viewport:device,state:state.value}
  try{
    const screen=await request<Screen>('open',{previewId:link.value.previewId,pageId:pageId.value,
      viewport:device,...(state.value?{state:state.value}:{})})
    received(screen,run)
  }catch(error){if(run===generation)failed(error)}
  finally{if(run===generation)busy.value=false}
}

function release(previewId?:string) {
  const owner=project.value
  // On project switch, preview::disconnect() closes the old session before the host replaces its owner.
  if(!previewId || !owner || owner.id!==session.owner)return
  // The native host accepts close even after the workspace becomes read-only.
  if(owner.readOnly || !owner.ready) {
    void native?.invoke('project_preview',{projectId:owner.id,op:'close',payload:{previewId}}).catch(()=>{})
    return
  }
  void session.release(previewId)
}

function forget() {
  reset()
  port.value=''
  portBlurred.value=false
  viewport.value='desktop'
  live.value=false
  warning.value=''
}

export function usePreviewLifetime() {
  const route=useRoute()
  watch(()=>project.value?.id,(owner,_,cleanup)=>{
    const scope=effectScope()
    session={...scope.run(()=>usePreviewSession(read))!,owner}
    cleanup(()=>{
      forget()
      scope.stop()
    })
  },{immediate:true,flush:'sync'})
  watch([()=>project.value?.revision,()=>project.value?.readOnly,()=>project.value?.ready],()=>{
    if(!link.value && !busy.value)return
    reset()
    warning.value=t('项目版本已变化，请重新连接。','Project changed. Connect again.')
  },{flush:'sync'})
  watch(pageId,()=>{state.value=''})
  watch(()=>route.name,name=>{
    if(name!=='studio' && name!=='review')forget()
  },{flush:'sync'})
  watch(selectedPage,page=>{if(!page || page.imported)forget()})
  watch([pageId,viewport,state],()=>{suggestion.value=undefined})
  window.addEventListener('pagehide',forget)
  onScopeDispose(()=>window.removeEventListener('pagehide',forget))
}

export function useSharedPreview(){
  return {...fields,link,live,viewport,state,active,busy,warning,suggestion,offered,outdated,connect,disconnect,open}
}
