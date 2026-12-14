import {computed,ref,shallowRef} from 'vue'
import {choosing,dirty,pageId,project,readContext,readStatus,recoveryNeeded,statusBusy,statusUnavailable,writing} from '../../host'
import {t} from '../../preferences'
import {confirmBindings,readBindings,reviewBindings,type BatchKind,type Review} from '../bindingBatch'
import {reasons,useBindingFilter} from './useBindingFilter'

function createBatch(){
  const selection=useBindingFilter()
  const busy=ref<'scan'|'preview'|'write'>()
  const review=shallowRef<Review>()
  const receiptIds=shallowRef<string[]>([])
  const previewId=ref('')
  const error=ref('')
  const notice=ref('')
  const progress=computed(()=>busy.value==='write'?t('等待系统确认并复核文件…','Waiting for approval and checking files…')
    :busy.value==='scan'?t('正在只读核对页面…','Checking pages without writing…')
    :busy.value==='preview'?t('正在计算差异，尚未写入…','Preparing changes. Nothing written yet…'):'')
  const pendingRecovery=ref(false)
  const generatorBlocked=ref(false)
  const recovering=computed(()=>pendingRecovery.value || !!project.value?.bindingRecoveryPending)
  const undoAvailable=ref(false)
  const locked=computed(()=>!project.value?.ready || !!project.value.readOnly || choosing.value || statusBusy.value || writing.value || recoveryNeeded.value)
  const writingBlocked=computed(()=>!!busy.value || locked.value || dirty.value || generatorBlocked.value)
  return {
    selection,busy,review,receiptIds,previewId,error,notice,progress,pendingRecovery,generatorBlocked,
    recovering,undoAvailable,locked,writingBlocked,epoch:ref(0),
  }
}

export function useBindingBatch(){
  const state=createBatch()
  return {
    ...state,
    clear:()=>clear(state),
    scan:()=>scan(state),
    prepare:(kind:BatchKind)=>prepare(state,kind),
    apply:()=>apply(state),
  }
}
type Batch=ReturnType<typeof createBatch>

function clear(state:Batch){
  state.epoch.value++
  state.generatorBlocked.value=false
  state.receiptIds.value=[]
  state.previewId.value=''
  state.review.value=undefined
  state.selection.reset()
  state.selection.rows.value=[]
  state.busy.value=undefined
  state.notice.value=''
  state.error.value=''
}

function problem(state:Batch,cause:unknown,write=false,confirmed=false){
  const {generatorBlocked,error,notice,pendingRecovery,undoAvailable,recovering}=state
  const {selected,rows}=state.selection
  const code=String(cause)
  const reason=code.includes('BINDING_BUILD_LOCK')
    ? t('检测到构建锁。若正在构建，请等待结束后重新核对。若持续出现，请排查构建状态，不要手动删锁。','Build lock detected. If a build is running, wait for it to finish and recheck. If this persists, inspect the build status. Do not delete the lock.')
    :code.includes('BINDING_GENERATION_PENDING')
      ? t('检测到生成事务记录。请先核对生成器状态，按项目流程完成恢复后重新核对，不要手动删除记录。','Generation record detected. Check the generator and complete recovery using the project workflow, then recheck. Do not delete the record.')
      :code.includes('BINDING_GENERATOR_UNAVAILABLE')
        ? t('无法核对生成器状态。请检查项目目录权限和文件占用情况后重新核对。','Could not check the generator. Check project folder permissions and whether files are in use, then recheck.')
        :''
  if(reason){
    generatorBlocked.value=true
    selected.value=[]
    rows.value=[]
    error.value=(confirmed?t('本批操作已完成，暂时无法复核。','Operation completed. Verification paused. '):'')+reason
    return
  }
  if(confirmed){
    error.value=t('文件操作已完成，但复核未通过。请检查源码和构建记录。','Files changed, but verification failed. Inspect source and build records.')
    return
  }
  if(code.includes('operation cancelled')){
    notice.value=t('已取消。没有写入文件。','Cancelled. No files written.')
    return
  }
  if(code.includes('BINDING_RECOVERY_REQUIRED'))pendingRecovery.value=true
  if(code.includes('NO_BINDING_UNDO'))undoAvailable.value=false
  error.value=code.includes('NO_BINDING_UNDO')?t('没有可撤回的绑定记录。','No binding batch is available to undo.')
    :code.includes('CONFLICT')?t('文件已被其他操作修改。请先核对本地改动，不要覆盖。','Files have changed. Check local edits before retrying.')
    :code.includes('STALE_REVISION')?t('预览已过期。请重新核对后再审阅差异。','Review expired. Check again before reviewing changes.')
    :code.includes('TARGET_ERROR')?t('无法解析项目文件，请检查 Vue 语法和布局文件。','Could not parse project files. Check Vue syntax and layouts.')
    :recovering.value?t('上次操作未完成，请先审阅恢复差异。','Review recovery changes for the interrupted operation first.')
    :write?t('未能确认写入结果。请重新核对项目，避免重复操作。','Could not verify the write. Check the project before retrying.')
    :t('无法完成核对。请检查项目文件后重试。','Could not complete this check. Verify the project files and retry.')
}

async function scan(state:Batch){
  const {busy,locked,selection:{rows}}=state
  if(busy.value || locked.value)return
  clear(state)
  const run=state.epoch.value
  busy.value='scan'
  try {
    const files=await readBindings()
    if(state.epoch.value===run)rows.value=files
  } catch(cause){if(state.epoch.value===run)problem(state,cause)}
  finally {if(state.epoch.value===run)busy.value=undefined}
}

async function prepare(state:Batch,kind:BatchKind){
  const {busy,writingBlocked,review,recovering,undoAvailable,receiptIds,previewId,error,notice}=state
  const {selected,rows}=state.selection
  if(writingBlocked.value || review.value)return
  if(kind==='bind' && (recovering.value || !selected.value.length || !selected.value.every(id=>rows.value.some(p=>p.pageId===id && p.reason==='ok'))))return
  if(kind==='undo' && !undoAvailable.value && !recovering.value)return
  const run=++state.epoch.value
  busy.value='preview'
  receiptIds.value=[]
  previewId.value=''
  error.value=notice.value=''
  try {
    const result=await reviewBindings(kind,selected.value,recovering.value)
    if(run!==state.epoch.value)return
    if(result.revision===null){
      error.value=t('未生成可写入的方案，请重新核对：','No changes can be approved. Check again: ')+
        result.files.filter(f=>f.reason!=='ok').map(f=>f.view+' · '+reasons.value[f.reason]).join(' / ')
      selected.value=[]
      rows.value=[]
    } else review.value=result
  } catch(cause){if(run===state.epoch.value)problem(state,cause)}
  finally {if(run===state.epoch.value)busy.value=undefined}
}

async function verify(state:Batch,run:number,kind:BatchKind,ids:string[],changed:number,recovery?:boolean){
  const {receiptIds,previewId,notice,selection:{rows}}=state
  rows.value=[]
  await readStatus()
  if(run!==state.epoch.value)return
  if(statusUnavailable.value)throw Error('NO_REFRESH')
  const current=await readBindings()
  if(run!==state.epoch.value)return
  rows.value=current
  void readContext()
  const verified=ids.every(id=>current.some(r=>r.pageId===id && r.reason===(kind==='bind'?'bound':'ok')))
  if(!verified)throw Error('VERIFY')
  receiptIds.value=ids
  if(kind==='bind')previewId.value=ids.includes(pageId.value)?pageId.value:ids[0]!
  notice.value=recovery&&!changed?t('已清除中断记录，源码没有变化。','Interrupted record cleared. Source unchanged.')
    :(kind==='bind'?t('本批已写入并核对源码绑定','Source bindings written and verified this batch')
      :recovery?t('已恢复并复核','Restored and rechecked'):t('已撤回并复核','Undone and rechecked'))+' · '+changed+t(' 页',changed===1?' page':' pages')
}

async function apply(state:Batch){
  const {busy,writingBlocked,review,recovering,undoAvailable,pendingRecovery,error,selection}=state
  if(writingBlocked.value || !review.value?.revision || recovering.value!==!!review.value.recovery)return
  const {kind,revision,recovery}=review.value
  const changed=review.value.files.filter(f=>f.edits.length).length
  const ids=review.value.files.map(f=>f.pageId)
  const run=++state.epoch.value
  busy.value='write'
  writing.value=true
  // Drop the displayed lines before native approval; they are never persisted.
  review.value=undefined
  selection.reset()
  let confirmed=false
  try {
    const receipt=await confirmBindings(kind,revision,ids)
    if(run!==state.epoch.value)return
    confirmed=true
    undoAvailable.value=receipt.undoAvailable
    pendingRecovery.value=false
    await verify(state,run,kind,ids,changed,recovery)
  } catch(cause) {
    if(run!==state.epoch.value)return
    problem(state,cause,true,confirmed)
    if(!confirmed && error.value){
      selection.rows.value=[]
      await readStatus()
      undoAvailable.value=!!project.value?.bindingUndoAvailable
    }
  } finally {
    writing.value=false
    if(run===state.epoch.value)busy.value=undefined
  }
}
