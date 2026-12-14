<script setup lang="ts">
import {computed,nextTick,onDeactivated,onUnmounted,ref,shallowRef,watch} from 'vue'
import BindingStatus from './BindingStatus.vue'
import {useRouter} from 'vue-router'
import {UiButton} from '@ui-manager/components'
import {choosing,diagnostics,dirty,pageId,project,readContext,readStatus,recoveryNeeded,statusBusy,statusUnavailable,writing} from '../host'
import {t} from '../preferences'
import {confirmBindings,limit,readBindings,reviewBindings,type BatchKind,type Entry,type Reason,type Review} from './bindingBatch'

const emit=defineEmits<{choose:[id:string]}>()
const groups=['all','ready','bound','manual','blocked','selected'] as const
type Group=typeof groups[number]
const labels=computed(()=>({
  all:t('全部','All'),ready:t('可绑定','Ready'),bound:t('已绑定','Bound'),
  manual:t('人工处理','Manual'),blocked:t('暂时阻止','Blocked'),selected:t('已选','Selected')
}))
const reasons=computed<Record<Reason,string>>(()=>({
  ok:t('可绑定','Ready to bind'),bound:t('已绑定','Already bound'),
  unsupported:t('不支持自动改写，请人工核对','Review manually; automatic editing unsupported'),
  syntax:t('无法解析 Vue 文件，请检查语法','Cannot parse Vue file. Check its syntax'),
  'layout-missing':t('缺少布局，请先查看工作区诊断','Missing layout. Review Workspace checks'),
  'layout-mismatch':t('布局与清单不一致，请核对本地改动','Layout does not match. Check local changes'),
  conflict:t('文件有冲突，请人工核对','File conflict. Review manually'),
  oversize:t('超出安全预览范围，请人工核对','Too large for safe preview. Review manually'),
}))
function group(reason:Reason):Group{
  if(reason==='ok')return 'ready'
  if(reason==='bound')return 'bound'
  return reason==='unsupported'||reason==='oversize'?'manual':'blocked'
}
const active=ref(false)
const dialog=ref<HTMLDialogElement>()
const heading=ref<HTMLElement>()
const list=ref<HTMLElement>()
const search=ref<HTMLInputElement>()
const filter=ref<Group>('all')
const query=ref('')
const offset=ref(0)
const selected=ref<string[]>([])
const rows=shallowRef<Entry[]>([])
const busy=ref<'scan'|'preview'|'write'>()
const review=shallowRef<Review>()
const router=useRouter()
const receiptIds=shallowRef<string[]>([])
const previewId=ref('')
const noticeForApproval=computed(()=>{
  if(review.value?.recovery && review.value.files.every(file=>!file.edits.length))
    return t('系统确认后仅清除中断记录，不改源码。','System approval clears the interrupted record only. No source changes.')
  if(review.value?.kind==='undo')return review.value.recovery
    ? t('系统确认后恢复差异所示的源码，成功后删除临时副本。','System approval restores the source changes shown. Temporary copies are removed on success.')
    : t('系统确认后还原所示源码。成功后删除临时副本和这批撤回记录。','System approval reverts the source shown. Success clears temporary copies and this undo record.')
  return t('系统确认后才改源码。成功后删除临时副本，仅最近一批可撤回。','Source edits require system approval. Success clears temporary copies. Only the last batch can be undone.')
})
const error=ref('')
const notice=ref('')
const progress=computed(()=>busy.value==='write'?t('等待系统确认并复核文件…','Waiting for approval and checking files…')
  :busy.value==='scan'?t('正在只读核对页面…','Checking pages without writing…')
  :busy.value==='preview'?t('正在计算差异，尚未写入…','Preparing changes. Nothing written yet…'):'')
watch(busy,state=>{if(state)heading.value?.focus()})
const pendingRecovery=ref(false)
const generatorBlocked=ref(false)
const recovering=computed(()=>pendingRecovery.value || !!project.value?.bindingRecoveryPending)
const targetLabel=computed(()=>review.value?.kind==='bind'?t('绑定后','After binding')
  :recovering.value?t('恢复后','After recovery'):t('撤回后','After undo'))
const undoAvailable=ref(false)
const baseline=computed(()=>diagnostics.value?.checks.layout)
const locked=computed(()=>!project.value?.ready || !!project.value.readOnly || choosing.value || statusBusy.value || writing.value || recoveryNeeded.value)
const writingBlocked=computed(()=>!!busy.value || locked.value || dirty.value || generatorBlocked.value)
const pages=computed(()=>new Map(project.value?.pages.map(p=>[p.id,p])))
const counts=computed(()=>({
  all:rows.value.length,ready:0,bound:0,manual:0,blocked:0,selected:selected.value.length,
  ...rows.value.reduce((totals,row)=>{const k=group(row.reason);totals[k]=(totals[k]??0)+1;return totals},{} as Partial<Record<Group,number>>)
}))
const matching=computed(()=>{
  const q=query.value.trim().toLowerCase().replaceAll('\\','/')
  return rows.value.filter(row=>{
    const matches=filter.value==='all' || (filter.value==='selected'?selected.value.includes(row.pageId):filter.value===group(row.reason))
    return matches && [row.pageId,row.view,pages.value.get(row.pageId)?.title].join(' ').toLowerCase().includes(q)
  })
})
const visible=computed(()=>matching.value.slice(offset.value,offset.value+limit))
const available=computed(()=>visible.value.filter(row=>row.reason==='ok'&&!selected.value.includes(row.pageId)))
const room=computed(()=>limit-selected.value.length)
const canAdd=computed(()=>!writingBlocked.value && !recovering.value && room.value>0)
const selectionHint=computed(()=>{
  const remaining=room.value,count=available.value.length
  if(writingBlocked.value||recovering.value||count<=remaining)return ''
  if(!remaining)return t('本批已选满 '+limit+' 页。请先取消部分勾选，或审阅已选页面。',
    'You’ve reached the limit of '+limit+' pages. Deselect a page or review your selection.')
  return t('可选 '+count+' 页，本批最多再选 '+remaining+' 页。请逐项勾选。',
    count+' eligible pages, but you can add only '+remaining+' more. Select them individually.')
})
watch([filter,query],()=>{offset.value=0})
watch(matching,items=>{if(offset.value>=items.length)offset.value=Math.max(0,Math.floor((items.length-1)/limit)*limit)})
function toggle(row:Entry){
  if(row.reason!=='ok' || writingBlocked.value || recovering.value)return
  if(selected.value.includes(row.pageId)){
    const previousIndex=visible.value.indexOf(row)
    selected.value=selected.value.filter(id=>id!==row.pageId)
    if(filter.value==='selected')void nextTick(()=>{
      const checks=list.value?.querySelectorAll<HTMLInputElement>('input:enabled')
      if(checks?.length)checks[Math.max(0,Math.min(previousIndex,checks.length-1))]?.focus()
      else search.value?.focus()
    })
  } else if(canAdd.value)selected.value.push(row.pageId)
}
function chooseVisible(){
  if(canAdd.value && available.value.length<=room.value){
    selected.value.push(...available.value.map(row=>row.pageId))
    void nextTick(first)
  }
}
function clearSelection(){
  selected.value=[]
  void nextTick(()=>search.value?.focus())
}
function go(delta:number){
  offset.value+=delta*limit
  void nextTick(()=>list.value?.focus())
}
function first(){
  // Only a selectable checkbox is a safe search destination. Page links exit
  // this dialog and discard the current selection when activated.
  list.value?.querySelector<HTMLInputElement>('input[type=checkbox]:enabled')?.focus()
}
function searchEnter(event:KeyboardEvent){
  if(event.isComposing)return
  event.preventDefault()
  first()
}
function keepFocus(event:KeyboardEvent){
  if(!dialog.value)return
  const controls=Array.from(dialog.value.querySelectorAll<HTMLElement>('button:enabled,input:enabled,select:enabled,summary,[tabindex="0"]'))
    .filter(el=>el.getClientRects().length>0)
  const firstControl=controls[0]
  const lastControl=controls.at(-1)
  const current=document.activeElement
  if(!firstControl||!lastControl){
    event.preventDefault()
    heading.value?.focus()
  } else if(event.shiftKey&&(current===firstControl||current===heading.value)){
    event.preventDefault()
    lastControl.focus()
  } else if(!event.shiftKey&&current===lastControl){
    event.preventDefault()
    firstControl.focus()
  }
}
function clearFilters(){query.value='';filter.value='all';void nextTick(()=>search.value?.focus())}

let epoch=0
let opener:HTMLElement|undefined
function clear(){
  epoch++
  generatorBlocked.value=false
  receiptIds.value=[]
  previewId.value=''
  review.value=undefined
  selected.value=[]
  rows.value=[]
  busy.value=undefined
  filter.value='all'
  query.value=''
  offset.value=0
  notice.value=''
  error.value=''
}
function dismiss(restore=true){
  if(busy.value==='write' && restore)return
  clear()
  dialog.value?.close()
  active.value=false
  if(restore)opener?.focus()
  opener=undefined
}
onDeactivated(()=>dismiss(false))
onUnmounted(()=>dismiss(false))
watch([project,choosing,recoveryNeeded],()=>{
  if(!active.value || busy.value==='write')return
  dismiss()
},{flush:'sync'})
function selectedPage(id:string){
  if(busy.value || !pages.value.has(id))return
  dismiss(false)
  emit('choose',id)
}
async function reviewStructure(){
  const id=previewId.value
  if(writingBlocked.value||!id||!receiptIds.value.includes(id)||!pages.value.has(id))return
  dismiss(false)
  pageId.value=id
  await router.push('/review')
  await nextTick()
  if(pageId.value!==id||router.currentRoute.value.path!=='/review')return
  const heading=document.querySelector<HTMLElement>('[data-review-structure]')
  heading?.focus({preventScroll:true})
  heading?.scrollIntoView({block:'center',behavior:'instant'})
}
function back(){
  if(busy.value==='write')return
  if(!review.value){dismiss();return}
  review.value=undefined
  void nextTick(()=>heading.value?.focus())
}
function problem(cause:unknown,write=false,confirmed=false){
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
async function scan(){
  if(busy.value || locked.value)return
  clear()
  const run=epoch
  busy.value='scan'
  try {
    const files=await readBindings()
    if(epoch===run)rows.value=files
  } catch(cause){if(epoch===run)problem(cause)}
  finally {if(epoch===run)busy.value=undefined}
}
async function open(event:MouseEvent){
  if(locked.value || active.value)return
  opener=event.currentTarget as HTMLElement
  pendingRecovery.value=false
  undoAvailable.value=!!project.value?.bindingUndoAvailable
  active.value=true
  await nextTick()
  dialog.value?.showModal()
  heading.value?.focus()
  await scan()
}
async function prepare(kind:BatchKind){
  if(writingBlocked.value || review.value)return
  if(kind==='bind' && (recovering.value || !selected.value.length || !selected.value.every(id=>rows.value.some(p=>p.pageId===id && p.reason==='ok'))))return
  if(kind==='undo' && !undoAvailable.value && !recovering.value)return
  const run=++epoch
  busy.value='preview'
  receiptIds.value=[]
  previewId.value=''
  error.value=notice.value=''
  try {
    const result=await reviewBindings(kind,selected.value,recovering.value)
    if(run!==epoch)return
    if(result.revision===null){
      error.value=t('未生成可写入的方案，请重新核对：','No changes can be approved. Check again: ')+
        result.files.filter(f=>f.reason!=='ok').map(f=>f.view+' · '+reasons.value[f.reason]).join(' / ')
      selected.value=[]
      rows.value=[]
    } else review.value=result
  } catch(cause){if(run===epoch)problem(cause)}
  finally {
    if(run===epoch){
      busy.value=undefined
      await nextTick()
      heading.value?.focus()
    }
  }
}
async function apply(){
  if(writingBlocked.value || !review.value?.revision || recovering.value!==!!review.value.recovery)return
  const {kind,revision,recovery}=review.value
  const changed=review.value.files.filter(f=>f.edits.length).length
  const ids=review.value.files.map(f=>f.pageId)
  const run=++epoch
  busy.value='write'
  writing.value=true
  // Drop the displayed lines before native approval; they are never persisted.
  review.value=undefined
  selected.value=[]
  filter.value='all'
  query.value=''
  offset.value=0
  let confirmed=false
  try {
    const receipt=await confirmBindings(kind,revision,ids)
    if(run!==epoch)return
    confirmed=true
    undoAvailable.value=receipt.undoAvailable
    pendingRecovery.value=false
    rows.value=[]
    await readStatus()
    if(run!==epoch)return
    if(statusUnavailable.value)throw Error('NO_REFRESH')
    const current=await readBindings()
    if(run!==epoch)return
    rows.value=current
    void readContext()
    const verified=ids.every(id=>current.some(r=>r.pageId===id && r.reason===(kind==='bind'?'bound':'ok')))
    if(!verified)throw Error('VERIFY')
    receiptIds.value=ids
    if(kind==='bind')previewId.value=ids.includes(pageId.value)?pageId.value:ids[0]!
    notice.value=recovery&&!changed?t('已清除中断记录，源码没有变化。','Interrupted record cleared. Source unchanged.')
      :(kind==='bind'?t('本批已写入并核对源码绑定','Source bindings written and verified this batch')
        :recovery?t('已恢复并复核','Restored and rechecked'):t('已撤回并复核','Undone and rechecked'))+' · '+changed+t(' 页',changed===1?' page':' pages')
  } catch(cause) {
    if(run!==epoch)return
    problem(cause,true,confirmed)
    if(!confirmed && error.value){
      rows.value=[]
      await readStatus()
      undoAvailable.value=!!project.value?.bindingUndoAvailable
    }
  } finally {
    writing.value=false
    if(run===epoch){
      busy.value=undefined
      await nextTick()
      heading.value?.focus()
    }
  }
}
</script>

<template>
  <UiButton variant="secondary" data-open-binding aria-haspopup="dialog" :disabled="locked" @click="open">
    {{project?.bindingRecoveryPending?t('恢复上次绑定','Recover bindings'):t('批量核对绑定','Check page bindings')}}
  </UiButton>
  <dialog v-if="active" ref="dialog" data-batch-dialog class="batch-window" aria-labelledby="binding-title" @cancel.prevent="back" @keydown.tab="keepFocus">
    <div class="batch-head">
      <h2 id="binding-title" tabindex="-1" ref="heading">{{review?(recovering?t('恢复上次中断的绑定','Recover interrupted bindings'):review.kind==='bind'?t('审阅源码差异','Review source changes'):t('审阅撤回差异','Review undo')):t('页面绑定','Page bindings')}}</h2>
      <UiButton variant="quiet" :disabled="busy==='write'" data-batch-close @click="dismiss()">{{t('关闭','Close')}}</UiButton>
    </div>
    <span class="batch-live" role="status" aria-atomic="true" data-batch-live>{{progress||notice}}</span>
    <div class="batch-body" :key="review?'review':'scan'" :aria-busy="!!busy">
      <p v-if="busy" class="explain">{{progress}}</p>
      <p v-if="error" class="issue" role="alert" data-batch-error>{{error}}</p>
      <section v-if="receiptIds.length" class="verification" data-batch-verification>
        <strong data-batch-notice>{{notice}}</strong>
        <dl>
          <div><dt>{{t('当前源码','Current source')}}</dt><dd data-batch-source-count>{{counts.bound}} {{t('页已绑定（全项目）',counts.bound===1?'page bound in this project':'pages bound in this project')}}</dd></div>
          <div><dt>{{t('构建记录','Build record')}}</dt><dd data-batch-history>
            <template v-if="project?.bindingStatus==='pending' && project.bindingPending?.length">{{project.bindingPending.length}} {{t('页待核实','pending')}}</template>
            <template v-else-if="project?.bindingStatus==='confirmed'">{{t('全部导入页已核实','All imported pages verified')}}</template>
            <template v-else>{{t('暂无匹配的构建记录','No matching build record')}}</template>
          </dd></div>
        </dl>
        <p>{{t('未构建，未验证运行效果。需要更新构建记录时请另行确认。','No rebuild or runtime test. Updating the build record needs separate approval.')}}</p>
        <template v-if="previewId">
          <div class="preview-next">
            <select v-if="receiptIds.length>1" v-model="previewId" data-batch-page :aria-label="t('选择本批要批注的页面','Choose a page from this batch')">
              <option v-for="id in receiptIds" :key="id" :value="id">{{pages.get(id)?.view}}</option>
            </select>
            <code v-else>{{pages.get(previewId)?.view}}</code>
            <UiButton variant="secondary" data-batch-preview :disabled="writingBlocked" aria-describedby="binding-preview-tip" @click="reviewStructure">{{t('查看结构并批注','Review structure and annotate')}}</UiButton>
          </div>
          <p id="binding-preview-tip">{{t('导入页可在这里核对结构。实际效果请到你已启动且信任的应用中查看。','Check the imported page structure here. Verify the result in your trusted running app.')}}</p>
        </template>
      </section>
      <p v-else-if="notice" class="inform" data-batch-notice>{{notice}}</p>
      <p v-if="dirty" class="issue">{{t('有未同步的编排草稿。请先在页面编排中同步或放弃改动，再修改绑定。','Unsynced Studio edits. Sync or discard them in Studio before changing bindings.')}}</p>
      <template v-if="!review && busy!=='write'">
        <p v-if="recovering" class="issue">{{t('上次写入中断。请先审阅恢复差异，不要开始新的绑定。','A previous write stopped. Review recovery before starting another batch.')}}</p>
        <div class="scan-note">
          <span>{{t('项目','Project')}} · <bdi>{{project?.name}}</bdi></span>
          <span>{{t('生成布局','Generated layouts')}} · {{baseline===true?t('完整','Intact'):baseline===false?t('需检查','Check required'):t('未核实','Unverified')}}</span>
          <span>{{t('Vue / Nuxt 运行效果未验证','Vue / Nuxt runtime unverified')}}</span>
        </div>
        <p class="explain">{{t('只读核对已保存的文件。勾选 1–5 页审阅差异，确认后才写入。','Checks saved files without writing. Select 1–5 pages to review. Changes require approval.')}}</p>
        <details v-if="rows.length" class="scope" data-batch-help>
          <summary>{{t('绑定会改什么？为什么有些页面需人工处理？','What changes? Why do some pages need manual review?')}}</summary>
          <div>
            <p>{{t('只为符合条件的单根元素页面引入布局，把原内容放进 content 插槽。不重排内容，不插入 CSS，不改路由，也不构建或验证运行效果。只能撤回最近一批。','For eligible single-root pages, this imports the layout and wraps the original content in its content slot. It does not reorder content, add CSS, edit routes, build or test the app. Only the latest batch can be undone.')}}</p>
            <p>{{t('多个根元素、动态指令、复杂脚本或自定义布局都可能需要人工处理。请打开页面核对具体结构，或交给开发助手审阅。','Multiple roots, dynamic directives, complex scripts or custom layouts may need manual work. Inspect the page structure or ask your agent to review it.')}}</p>
          </div>
        </details>
        <div v-if="rows.length" class="groups" role="group" :aria-label="t('按源码状态筛选','Filter source status')">
          <button v-for="g in groups" :key="g" type="button" :data-binding-group="g" :aria-pressed="filter===g" @click="filter=g">
            {{labels[g]}} <span>{{counts[g]}}</span>
          </button>
        </div>
        <template v-if="rows.length">
          <div class="finder">
            <input type="search" v-model="query" ref="search" data-batch-query :aria-label="t('搜索页面、ID 或路径','Search pages, IDs or paths')" :placeholder="t('搜索页面、ID 或路径','Search pages, IDs or paths')" @keydown.enter="searchEnter">
            <UiButton variant="quiet" data-batch-select :aria-describedby="selectionHint?'batch-limit':undefined" :disabled="!canAdd || !available.length || available.length>room" @click="chooseVisible">{{t('选中本页可绑定项','Select eligible on this page')}}</UiButton>
          </div>
          <p v-if="selectionHint" class="explain" role="status" id="batch-limit" data-batch-limit>{{selectionHint}}</p>
          <div v-if="!matching.length" class="finder">
            <p role="status">{{t('没有匹配的页面。','No matching pages.')}}</p>
            <UiButton variant="quiet" @click="clearFilters">{{t('清空筛选','Clear filters')}}</UiButton>
          </div>
          <ul v-else ref="list" tabindex="-1" :aria-label="t('源码核对结果','Source check results')">
            <li v-for="row in visible" :key="row.pageId" :data-binding-row="row.pageId" :data-category="group(row.reason)" :class="{chosen:selected.includes(row.pageId)}">
              <input v-if="row.reason==='ok'" type="checkbox" :aria-label="t('选择 ','Select ')+row.view" :checked="selected.includes(row.pageId)"
                :aria-describedby="selectionHint && !room && !selected.includes(row.pageId)?'batch-limit':undefined"
                :disabled="writingBlocked || recovering || (!room && !selected.includes(row.pageId))" @change="toggle(row)">
              <button type="button" class="view-target" :title="t('返回工作区查看，清空本次勾选','View in Workspace and clear this selection')" :aria-label="t('返回工作区查看并清空本次勾选：','View in Workspace and clear this selection: ')+row.view" :aria-current="row.pageId===pageId?'page':undefined" @click="selectedPage(row.pageId)">
                <bdi>{{pages.get(row.pageId)?.title}} · {{row.pageId}}</bdi>
                <code>{{row.view}}</code>
              </button>
              <span class="reason">{{reasons[row.reason]}}</span>
              <BindingStatus v-if="row.reason==='syntax'||row.reason==='unsupported'" compact class="inline-check"
                :id="row.pageId" :view="row.view" :paused="!!busy"/>
            </li>
          </ul>
          <div class="pager">
            <span role="status">{{matching.length?offset+1:0}}–{{offset+visible.length}} {{t('项，共','of')}} {{matching.length}} {{t('项','results')}}</span>
            <UiButton variant="quiet" :disabled="!offset" @click="go(-1)">{{t('上一页','Previous')}}</UiButton>
            <UiButton variant="quiet" :disabled="offset+limit>=matching.length" @click="go(1)">{{t('下一页','Next')}}</UiButton>
          </div>
        </template>
        <p v-if="selected.length" class="explain" data-batch-selection>{{t('已选','Selected')}} {{selected.length}} · {{selected.map(id=>pages.get(id)?.view).join(' · ')}}</p>
      </template>
      <section v-else-if="review" :data-batch-review="recovering?'recover':review.kind">
        <p class="explain">{{t('未写入。仅列出将改动的业务源码行，包含换行和缩进。请逐项核对。','Not written yet. Only changed lines of source are shown, including line breaks and indentation. Review each file.')}}</p>
        <p v-if="review.kind==='bind' && undoAvailable" class="issue">{{t('确认并写入成功后，新的绑定记录将替换上一批撤回记录。','A successful write replaces undo history for the previous batch.')}}</p>
        <details v-for="file in review.files" :key="file.pageId" open :data-batch-file="file.pageId">
          <summary><bdi>{{file.view}}</bdi> · {{file.edits.length}} {{t('处变更',file.edits.length===1?'change':'changes')}}</summary>
          <p v-if="!file.edits.length" class="explain">{{t('文件未发生变化。确认后仅清除中断记录。','File unchanged. Approval clears the interrupted record only.')}}</p>
          <div v-for="change in file.edits" :key="change.line+':'+change.column" class="change">
            <small>{{t('第 ','Line ')}}{{change.line}}{{t(' 行，第 ', ', column ')}}{{change.column}}{{t(' 列','')}}</small>
            <div class="before"><b>{{t('修改前','Before')}}</b><pre role="group" :aria-label="file.view+' · '+t('第 ','Line ')+change.line+t(' 行 · 修改前',' · Before')" tabindex="0" v-text="change.before"></pre></div>
            <div class="after"><b>{{targetLabel}}</b><pre role="group" :aria-label="file.view+' · '+t('第 ','Line ')+change.line+t(' 行 · ',' · ')+targetLabel" tabindex="0" v-text="change.after"></pre></div>
          </div>
        </details>
        <p v-if="review.kind==='bind'" class="explain">{{t('写入时在本机临时备份所选源码。成功后仅保留最近一批的插入记录与文件摘要供撤回，不自动构建或提交。','Local source copies are temporary. Only the most recent batch’s insertions and file hashes are kept for undo. No automatic build or commit.')}}</p>
      </section>
    </div>
    <div class="batch-foot" :class="{approval:!!review}">
      <template v-if="review">
        <p id="binding-approval" data-batch-safety>{{noticeForApproval}}</p>
        <UiButton variant="secondary" data-batch-back :aria-label="t('返回，不写入','Back without writing')" @click="back">{{t('返回','Back')}}</UiButton>
        <UiButton data-batch-apply aria-describedby="binding-approval" :disabled="writingBlocked" @click="apply">{{recovering?t('确认恢复','Confirm recovery'):review.kind==='undo'?t('确认撤回','Confirm undo'):t('确认绑定','Confirm binding')}} · {{review.files.length}}</UiButton>
      </template>
      <template v-else>
        <UiButton variant="quiet" data-batch-refresh :disabled="!!busy || locked" @click="scan">{{t('重新核对','Recheck')}}</UiButton>
        <UiButton v-if="recovering || undoAvailable" variant="secondary" data-batch-undo :disabled="writingBlocked" @click="prepare('undo')">{{recovering?t('审阅恢复差异','Review recovery'):t('撤回上一批…','Undo last batch…')}}</UiButton>
        <UiButton v-if="selected.length" variant="quiet" data-batch-clear :disabled="!!busy" @click="clearSelection">{{t('清空选择','Clear selection')}}</UiButton>
        <UiButton v-if="!recovering" data-batch-prepare :disabled="writingBlocked || !selected.length" @click="prepare('bind')">{{t('审阅差异','Review changes')}} · {{selected.length}}</UiButton>
      </template>
    </div>
  </dialog>
</template>

<style scoped>
.batch-window {
  position:fixed; inset:0; margin:auto; padding:0; inline-size:min(57rem,calc(100vw - 2rem)); max-inline-size:none;
  max-block-size:calc(100dvh - 2rem); border:1px solid var(--ui-border-subtle); border-radius:1rem;
  color:var(--ui-text-primary); background:var(--ui-bg-surface); font-size:.875rem; line-height:1.5; overflow-wrap:anywhere;
}
.batch-window:modal { display:grid; grid-template-rows:auto minmax(0,1fr) auto; overflow:hidden }
.batch-window::backdrop { background:color-mix(in srgb,CanvasText 32%,transparent) }
.batch-head,.batch-foot,.finder,.groups,.pager,.scan-note { display:flex; align-items:center; flex-wrap:wrap; gap:.3rem .625rem }
.batch-head,.batch-foot {padding:.8rem 1.25rem;justify-content:space-between}
.batch-head h2 { font-size:1.1rem; inline-size:fit-content; max-inline-size:100%; min-inline-size:0 }
.batch-live {position:absolute;overflow:hidden;clip-path:inset(50%);inline-size:1px;block-size:1px}
.batch-window details.scope {border:0; font-size:.8125rem}
.batch-window .scope summary {color:var(--ui-brand);padding:.35rem 0}
.scope p {margin:.4rem 0;color:var(--ui-text-secondary)}
.batch-foot { border-block-start:1px solid var(--rule); justify-content:flex-end }
.approval {display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:.45rem .75rem}
.approval p {margin:0;color:var(--ui-text-primary);font-size:.8125rem;line-height:1.45}
.verification {border:1px solid var(--rule);border-inline-start:.2rem solid var(--ui-success);border-radius:.55rem;padding:.75rem 1rem;margin:.2rem 0 .75rem}
.verification strong {font-size:.95rem;color:var(--ui-success)}
.verification dl,.preview-next {display:flex;gap:.45rem 1.5rem;align-items:center;flex-wrap:wrap;margin:.4rem 0}
.verification dl div {display:flex;flex-wrap:wrap;gap:.25rem .6rem}
.verification dt,.verification p {margin:0;color:var(--ui-text-secondary);font-size:.8125rem}
.verification dd {margin:0;font-weight:550;font-size:.8125rem}
.preview-next {gap:.5rem;margin-block-start:.75rem}
.preview-next select {min-inline-size:0;max-inline-size:100%;background:var(--ui-bg-canvas);color:var(--ui-text-primary);border:1px solid var(--ui-border-default);border-radius:var(--ui-control-radius);padding:.45rem .5rem}
.preview-next code {white-space:pre-wrap;overflow-wrap:anywhere}
.batch-body { overflow:auto; overscroll-behavior:contain; padding:0 1.25rem .75rem; min-inline-size:0 }
.batch-window button {max-inline-size:100%; white-space:normal}
.batch-body {scroll-padding-block:.5rem}
.batch-window :is(input,button,summary,pre,select):focus-visible {outline:2px solid var(--ui-brand);outline-offset:2px}
.batch-window :is(.explain,.scan-note,.pager) {color:var(--ui-text-secondary);font-size:.8125rem;margin:.35rem 0}
.scan-note {gap:.3rem 1.25rem}
.groups {gap:.375rem; margin:.8rem 0}
.groups button {border:1px solid var(--rule); border-radius:var(--ui-control-radius);padding:.35rem .6rem;font-size:.8125rem;min-block-size:2.25rem}
.groups button:enabled:not([aria-pressed=true]):hover {border-color:var(--ui-brand)}
.groups button[aria-pressed=true] {color:var(--ui-text-inverse);background:var(--ui-brand);border-color:var(--ui-brand)}
.groups span {font-weight:650;font-variant-numeric:tabular-nums;margin-inline-start:.2rem}
.finder input {min-inline-size:0; flex:1 1 15rem; padding:.5rem .75rem; background:var(--ui-bg-canvas);color:var(--ui-text-primary);border:1px solid var(--ui-border-default);border-radius:var(--ui-control-radius)}
.finder input::placeholder {color:var(--ui-text-secondary)}
.batch-window ul {padding:0; margin:.75rem 0 .25rem; list-style:none; border:1px solid var(--rule);border-radius:.625rem}
.batch-window li {display:grid;grid-template-columns:2rem minmax(0,1fr) minmax(8rem,33%);align-items:center; padding:.5rem .75rem;gap:.125rem .375rem}
.batch-window li+li {border-block-start:1px solid var(--rule)}
.batch-window li.chosen {background:var(--ui-brand-subtle)}
.batch-window li:first-child {border-start-start-radius:.625rem;border-start-end-radius:.625rem}
.batch-window li:last-child {border-end-start-radius:.625rem;border-end-end-radius:.625rem}
.batch-window input[type=checkbox] {inline-size:1.5rem;block-size:1.5rem;margin:0;justify-self:center;cursor:pointer;accent-color:var(--ui-brand)}
.batch-window input:disabled {cursor:not-allowed}
.view-target {display:grid;grid-column:2;padding:.125rem .375rem;border:0;min-block-size:2.75rem;color:var(--ui-text-primary);text-align:start;gap:.1rem;min-inline-size:0;overflow-wrap:anywhere; justify-items:start}
.view-target bdi {font-size:.875rem;font-weight:600;}
.view-target code {font:.8rem/1.4 var(--ui-mono);color:var(--ui-text-secondary);white-space:pre-wrap}
.view-target:is(:hover,:focus-visible) bdi {text-decoration:underline;text-underline-offset:.2em}
.inline-check {grid-column:2/-1;min-inline-size:0;padding-block-start:.375rem}
.inline-check :deep([data-batch-reason-check]) {padding-inline:.375rem}
.reason {text-align:end;color:var(--ui-text-secondary);font-size:.8125rem;padding-inline:.375rem}
li[data-category=ready] .reason {color:var(--ui-brand);font-weight:600}
li[data-category=bound] .reason {color:var(--ui-success)}
li[data-category=blocked] .reason {color:var(--ui-danger)}
.pager span {margin-inline-end:auto;font-variant-numeric:tabular-nums}
.issue,.inform {padding:.65rem .75rem; border-radius:.5rem;margin:.3rem 0}
.issue {background:var(--ui-danger-subtle);color:var(--ui-danger)}
.inform {background:var(--ui-info-subtle);color:var(--ui-info)}
.batch-window details {border-block-start:1px solid var(--rule);margin:.45rem 0}
.batch-window summary {padding:.625rem .125rem;cursor:pointer; font-weight:600;color:var(--ui-text-primary)}
.change {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.375rem;margin-block-end:.85rem}
.change small {grid-column:1/-1;color:var(--ui-text-secondary)}
.change div {padding:.55rem .75rem;border-radius:.5rem;font-size:.8125rem}
.change .before {background:var(--ui-bg-subtle);color:var(--ui-text-secondary)}
.change .after {background:var(--ui-success-subtle);color:var(--ui-success);border-inline-start:3px solid currentColor;padding-inline-start:calc(.75rem - 3px)}
.change pre {padding:0;margin:.25rem 0 0;max-block-size:min(16rem,32dvh);overflow:auto;color:var(--ui-text-primary);background:transparent;overflow-wrap:anywhere;font:.8125rem/1.55 var(--ui-mono);white-space:pre-wrap;tab-size:2}
.change pre:empty::before {content:"∅"}
[data-batch-review=undo] .after {background:var(--ui-info-subtle);color:var(--ui-info)}
[data-batch-review=recover] .after {background:var(--ui-warning-subtle);color:var(--ui-warning)}
@media (max-width:48rem){
  .approval {grid-template-columns:minmax(0,auto) minmax(0,auto);gap:.5rem;justify-content:stretch}
  .approval p {grid-column:1/-1;max-inline-size:none}
  .verification {padding:.65rem}
}
@media (max-width:42rem){
  .batch-window {inline-size:calc(100vw - 1rem);max-block-size:calc(100dvh - 1rem)}
  .batch-head,.batch-foot {padding:.55rem .75rem}
  .batch-head {display:grid;grid-template-columns:minmax(0,1fr) auto}
  .batch-head h2 {text-wrap:balance}
  .batch-foot button {padding-inline:.375rem;text-wrap:balance}
  .batch-foot:not(.approval) {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.375rem}
  .batch-foot :is([data-batch-prepare],[data-batch-undo]):last-child:nth-child(odd) {grid-column:1/-1}
  .batch-body {padding:0 .75rem .5rem}
  .groups {display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
  .groups button {padding-inline:.25rem}
  .batch-window li {grid-template-columns:1.5rem minmax(0,1fr);padding:.5rem}
  .batch-window input[type=checkbox] {grid-row:1/3}
  .preview-next {display:grid;grid-template-columns:minmax(0,1fr)}
  .preview-next :is(select,button) {inline-size:100%}
  .reason {grid-column:2;text-align:start}
  .change {grid-template-columns:minmax(0,1fr)}
}
@media (max-height:26rem){
  .batch-window:modal {display:block;overflow:auto}
  .batch-body {overflow:visible}
}
@media (max-width:22rem) {
  .groups {grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (forced-colors:active){
  .batch-window,.batch-window button,.batch-window .change div {border:1px solid ButtonText}
  .groups button[aria-pressed=true] {text-decoration:underline 2px; text-underline-offset:.18em}
  .batch-window :is(input,button,summary,pre,select):focus-visible {outline:2px solid Highlight;outline-offset:2px}
  .batch-window .change .after {border-inline-start:3px solid ButtonText}
  .batch-window::backdrop {background:transparent}
}
</style>
