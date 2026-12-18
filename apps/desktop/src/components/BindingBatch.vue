<script setup lang="ts">
import {nextTick,onDeactivated,onUnmounted,ref,watch} from 'vue'
import {useRouter} from 'vue-router'
import {UiButton} from '@ui-manager/components'
import {choosing,dirty,pageId,project,recoveryNeeded} from '../host'
import {t} from '../preferences'
import BatchApproval from './binding/BatchApproval.vue'
import BatchHelp from './binding/BatchHelp.vue'
import BatchReview from './binding/BatchReview.vue'
import BatchSelection from './binding/BatchSelection.vue'
import {useBindingBatch} from './binding/useBindingBatch'

const emit=defineEmits<{choose:[id:string]}>()
const {
  busy,selection,review,receiptIds,previewId,notice,progress,error,pendingRecovery,recovering,
  locked,writingBlocked,undoAvailable,clear,scan,prepare,apply,
}=useBindingBatch()
const {counts,pages,selected,rows}=selection
const picker=ref<InstanceType<typeof BatchSelection>>()
const active=ref(false)
const dialog=ref<HTMLDialogElement>()
const heading=ref<HTMLElement>()
const router=useRouter()
let opener:HTMLElement|undefined
watch(busy,(state,previous)=>{
  if(state || previous==='write' || previous==='preview')heading.value?.focus()
},{flush:'post'})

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
watch([project,choosing,recoveryNeeded],([current],[previous])=>{
  if(!active.value || busy.value==='write')return
  // Activity polling returns a fresh copy of the same project summary.
  if(current!==previous && JSON.stringify(current)===JSON.stringify(previous))return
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
      <p v-if="dirty" class="issue">{{t('有未同步的编排草稿。请先在页面工作台中同步或放弃改动，再修改绑定。','Unsynced Studio edits. Sync or discard them in Studio before changing bindings.')}}</p>
      <template v-if="!review && busy!=='write'">
        <p v-if="recovering" class="issue">{{t('上次写入中断。请先审阅恢复差异，不要开始新的绑定。','A previous write stopped. Review recovery before starting another batch.')}}</p>
        <BatchHelp :has-rows="!!rows.length" />
        <BatchSelection v-if="rows.length" ref="picker" :selection="selection"
          :blocked="writingBlocked || recovering" :busy="!!busy" @choose="selectedPage" />
      </template>
      <BatchReview v-else-if="review" :review="review" :recovering="recovering" :undo-available="undoAvailable" />
    </div>
    <BatchApproval v-if="review" :review="review" :recovering="recovering" :writing-blocked="writingBlocked"
      @apply="apply" @back="back" />
    <div v-else class="batch-foot">
      <UiButton variant="quiet" data-batch-refresh :disabled="!!busy || locked" @click="scan">{{t('重新核对','Recheck')}}</UiButton>
      <UiButton v-if="recovering || undoAvailable" variant="secondary" data-batch-undo :disabled="writingBlocked" @click="prepare('undo')">{{recovering?t('审阅恢复差异','Review recovery'):t('撤回上一批…','Undo last batch…')}}</UiButton>
      <UiButton v-if="selected.length" variant="quiet" data-batch-clear :disabled="!!busy" @click="picker?.clearSelection()">{{t('清空选择','Clear selection')}}</UiButton>
      <UiButton v-if="!recovering" data-batch-prepare :disabled="writingBlocked || !selected.length" @click="prepare('bind')">{{t('审阅差异','Review changes')}} · {{selected.length}}</UiButton>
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
.batch-head,.batch-foot:not(.approval) { display:flex; align-items:center; flex-wrap:wrap; gap:.3rem .625rem }
.batch-head,.batch-foot {padding:.8rem 1.25rem}
.batch-head {justify-content:space-between}
.batch-head h2 { font-size:1.1rem; inline-size:fit-content; max-inline-size:100%; min-inline-size:0 }
.batch-live {position:absolute;overflow:hidden;clip-path:inset(50%);inline-size:1px;block-size:1px}
.batch-foot { border-block-start:1px solid var(--rule) }
.batch-foot:not(.approval) {justify-content:flex-end}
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
.batch-window :deep(button) {max-inline-size:100%; white-space:normal}
.batch-body {scroll-padding-block:.5rem;scrollbar-width:thin}
.batch-window :deep(:is(input,button,summary,pre,select):focus-visible) {outline:2px solid var(--ui-brand);outline-offset:2px}
.batch-window :deep(.explain) {color:var(--ui-text-secondary);font-size:.8125rem;margin:.35rem 0}
.batch-window :deep(.issue),.inform {padding:.65rem .75rem; border-radius:.5rem;margin:.3rem 0}
.batch-window :deep(.issue) {background:var(--ui-danger-subtle);color:var(--ui-danger)}
.inform {background:var(--ui-info-subtle);color:var(--ui-info)}
@media (max-width:48rem){
  .verification {padding:.65rem}
}
@media (max-width:42rem){
  .batch-window {inline-size:calc(100vw - 1rem);max-block-size:calc(100dvh - 1rem)}
  .batch-head,.batch-foot {padding:.55rem .75rem}
  .batch-head {display:grid;grid-template-columns:minmax(0,1fr) auto}
  .batch-head h2 {text-wrap:balance}
  .batch-foot :deep(button) {padding-inline:.375rem;text-wrap:balance}
  .batch-foot:not(.approval) {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.375rem}
  .batch-foot :is([data-batch-prepare],[data-batch-undo]):last-child:nth-child(odd) {grid-column:1/-1}
  .batch-body {padding:0 .75rem .5rem}
  .preview-next {display:grid;grid-template-columns:minmax(0,1fr)}
  .preview-next :is(select,button) {inline-size:100%}
}
@media (max-height:26rem){
  .batch-window:modal {display:block;overflow:auto}
  .batch-body {overflow:visible}
}
@media (forced-colors:active){
  .batch-window,.batch-window :deep(button) {border:1px solid ButtonText}
  .batch-window :deep(:is(input,button,summary,pre,select):focus-visible) {outline:2px solid Highlight;outline-offset:2px}
  .batch-window::backdrop {background:transparent}
}
</style>
