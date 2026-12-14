<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {UiButton} from '@ui-manager/components'
import ReviewLayout from '../ui-gen/review.layout.vue'
import {expert,t} from '../preferences'
import {context,contextFailed,noteDrafts,pageId,project,selectedPage,readContext,readStatus,writing} from '../host'
import ProjectPreview from '../components/ProjectPreview.vue'
import ReviewChecks from '../components/ReviewChecks.vue'
import {readNotes,addNote,type Note,type Validation} from './ReviewTransport'

const viewport=ref('desktop')
const pageChoices=computed(()=>{
  const pages=project.value?.pages ?? []
  const counts=new Map<string,number>()
  for(const page of pages)counts.set(page.title,(counts.get(page.title)??0)+1)
  return pages.map(page=>({
    id:page.id,
    label:counts.get(page.title)===1?page.title:page.title+' · '+(page.view || page.id),
  }))
})
const editor=ref<HTMLTextAreaElement>()
function focusNote(){editor.value?.focus()}
const rows=computed(() => context.value?.rows.filter(row => row.length) ?? [])
const overlays=computed(() => context.value?.overlays ?? [])
const slots=computed(() => [...rows.value.flat(),...overlays.value])
const slot=ref('')
const wholePage=ref(false)
const target=computed({
  get:()=>wholePage.value?'':slot.value,
  set:(value:string)=>{wholePage.value=!value;slot.value=value},
})
function selectSlot(id:string){
  if(!busy.value && slots.value.includes(id))target.value=id
}
const pageKey=computed(()=>JSON.stringify([pageId.value,selectedPage.value?.view??selectedPage.value?.route]))
const drafts=computed(()=>noteDrafts.value.get(pageKey.value))
const message=computed({
  get:()=>wholePage.value||slot.value ? drafts.value?.get(slot.value) ?? '' : '',
  set:(text:string)=>{
    if(!project.value?.ready || project.value.readOnly || (!wholePage.value&&!slot.value))return
    // Insertion order remembers the last edited target. The empty key is the whole page.
    const next=new Map(drafts.value)
    next.delete(slot.value)
    if(text)next.set(slot.value,text)
    if(next.size)noteDrafts.value.set(pageKey.value,next)
    else noteDrafts.value.delete(pageKey.value)
  },
})
const items=ref<Note[]>([])
const cursor=ref<string>()
const validation=ref<Validation>()
const expandedQueue=ref(false)
const refreshing=ref(false)
const disconnected=ref(false)
const busy=ref(false)
const failure=ref(false)
const saved=ref(false)
const cancelled=ref(false)
let session=0

function restoreTarget(){
  if(!contextFailed.value && context.value?.page!==pageId.value)return
  const available=slots.value
  const recent=Array.from(drafts.value?.keys()??[]).reverse().find(key=>!key || available.includes(key))
  target.value=recent ?? available[0] ?? ''
}
watch([slots,contextFailed], ([next])=>{
  if(!wholePage.value && !next.includes(slot.value))restoreTarget()
})
async function pull(more=false,background=false) {
  const selected=pageId.value
  const request=++session
  if (!selected || !project.value?.ready) return
  if(!background){busy.value=true; failure.value=false}
  const revision=project.value.revision
  try {
    const result=await readNotes(selected,more ? cursor.value : undefined)
    if (request!==session || selected!==pageId.value || revision!==project.value?.revision) return
    items.value=more ? [...items.value,...result.items] : result.items
    cursor.value=result.cursor
    validation.value=result.validation
    expandedQueue.value=more
    disconnected.value=false
  } catch {
    if(request!==session)return
    validation.value=undefined
    disconnected.value=true
    if(!background)failure.value=true
  } finally { if(request===session && !background)busy.value=false }
}
// A missing item is never interpreted as a resolution. Review status is provided by the project.
const poll=window.setInterval(async()=>{
  if (busy.value || refreshing.value || expandedQueue.value || document.hidden) return
  refreshing.value=true
  try{await pull(false,true)}finally{refreshing.value=false}
},6000)
onBeforeUnmount(()=>{session++;window.clearInterval(poll)})
watch(()=>project.value?.revision,()=>{validation.value=undefined;disconnected.value=true})

watch(pageKey, () => {
  wholePage.value=false;slot.value=''
  validation.value=undefined;expandedQueue.value=false;disconnected.value=false
  items.value=[];cursor.value=undefined;cancelled.value=false;saved.value=false
  restoreTarget()
  void pull()
},{immediate:true})
async function add(){
  const selected=pageId.value
  if(busy.value || !message.value.trim() || (!wholePage.value && !slots.value.includes(slot.value)))return
  ++session
  busy.value=true
  const pending=noteDrafts.value
  const submittedKey=pageKey.value
  const section=slot.value
  const text=message.value
  writing.value=true
  cancelled.value=false
  failure.value=false
  saved.value=false
  function clearSubmittedDraft(){
    const notes=pending.get(submittedKey)
    if(notes?.get(section)!==text)return
    notes.delete(section)
    if(!notes.size)pending.delete(submittedKey)
  }
  try{
    await addNote(selected,section,text.trim())
    clearSubmittedDraft()
    if(pending!==noteDrafts.value || submittedKey!==pageKey.value)return
    saved.value=true
    await Promise.all([pull(),readContext()])
  }catch(error) {cancelled.value=String(error).includes('cancelled');failure.value=!cancelled.value}
  finally {busy.value=false;writing.value=false}
}
async function refresh() {
  saved.value=false
  cancelled.value=false
  await readStatus()
  await Promise.all([pull(),readContext()])
}
</script>

<template>
  <header class="review-head">
    <div>
      <h1>{{t('页面批注','Page review')}}</h1>
      <p>{{t('选择页面或区块，标出希望修改的地方。','Choose a page or section and describe what needs to change.')}}</p>
    </div>
    <RouterLink to="/studio">{{t('编辑页面布局','Edit layout')}}</RouterLink>
  </header>
  <ReviewLayout>
    <template #preview-host>
      <section class="review-area" :aria-label="t('结构预览','Structure preview')">
        <div class="controls">
          <label>{{t('项目页面','Page')}}
            <select v-model="pageId" data-review-page :disabled="busy">
              <option v-for="entry in pageChoices" :key="entry.id" :value="entry.id">{{entry.label}}</option>
            </select>
          </label>
          <label>{{t('宽度','Width')}}
            <select v-model="viewport">
              <option value="desktop">{{t('桌面','Desktop')}}</option>
              <option value="tablet">{{t('平板','Tablet')}}</option>
              <option value="phone">{{t('手机','Phone')}}</option>
            </select>
          </label>
        </div>
        <code v-if="selectedPage?.view" data-review-file>{{selectedPage.view}}</code>
        <p v-if="selectedPage?.imported" id="imported-note" data-preview-imported class="imported-note">
          <strong>{{t('导入页仅支持结构批注。','Imported pages support structure review only.')}}</strong>
          {{t('查看运行效果，请在你已启动且信任的 Vue 或 Nuxt 应用中打开实际路由，不要使用简报推断的路径。','To check the result, open the actual route in your trusted running Vue or Nuxt app, not the path inferred in the brief.')}}
        </p>
        <!-- Unmount to release an existing adapter session when switching to an imported page. -->
        <ProjectPreview v-else-if="selectedPage && !project?.readOnly" :viewport="viewport" :slots="slots" :editing="!!message || busy" @select="selectSlot"/>
        <h2 class="structure" data-review-structure tabindex="-1" :aria-describedby="selectedPage?.imported?'imported-note':undefined">{{t('结构线框 · 非实景画面','Layout wireframe · not a live view')}}</h2>
        <button v-if="slot" type="button" class="jump-note" :disabled="busy" @click="focusNote">
          {{t('批注当前区块','Annotate section')}} · <strong :key="slot">{{ slot }}</strong>
        </button>
        <p v-if="contextFailed" role="alert">{{t('读取失败，请刷新页面。','Could not read the page. Refresh to try again.')}}</p>
        <p v-if="context && !context.complete" class="hint">{{t('仅展示上下文返回的部分区块。','Showing a partial page from the current context.')}}</p>
        <div v-if="project?.readOnly" role="status">{{t('只读项目，保留批注记录。','Read-only project. Existing notes are available.')}}</div>
        <div v-else-if="!context && !contextFailed" role="status">{{t('正在读取页面结构…','Reading page structure…')}}</div>
        <div v-else-if="context && !slots.length" role="status">{{t('当前页面没有可定位的区块，可改为整页批注。','No addressable sections. Add a page note instead.')}}</div>
        <div v-else-if="context" class="canvas" :data-width="viewport">
          <div v-if="context" :key="pageId" class="wireframe">
            <div v-for="row in rows" :key="row[0]" class="wire-row">
              <button type="button" v-for="key in row" :key="key" :disabled="busy" :aria-pressed="slot===key" @click="selectSlot(key)">{{ key }}</button>
            </div>
            <div v-if="overlays.length" class="wire-row">
              <strong>{{t('浮层','Overlays')}}</strong>
              <button type="button" v-for="key in overlays" :key="key" :aria-pressed="slot===key" @click="selectSlot(key)">{{key}}</button>
            </div>
          </div>
        </div>
        <p v-if="expert && context"><code>{{context.view}} · {{context.rev}}</code></p>
      </section>
    </template>
    <template #review-panel>
      <aside class="queue" :aria-label="t('批注面板','Review panel')">
        <h2 v-if="!project?.readOnly">{{t('添加批注','Add a note')}}</h2>
        <form v-if="!project?.readOnly" @submit.prevent="add">
          <label>{{t('区块','Section')}}<select v-model="target" :disabled="busy">
            <option value="">{{t('整页批注','Whole page')}}</option>
            <option v-for="key in slots" :key="key" :value="key">{{key}}</option>
          </select></label>
          <label>{{t('批注内容','Note')}}<textarea ref="editor" v-model="message" :aria-describedby="message?'draft-hint':undefined" rows="3" required maxlength="320" :disabled="busy || (!slot && !wholePage)" @input="saved=false;cancelled=false"></textarea></label>
          <p v-if="message" id="draft-hint" data-note-draft class="hint">{{t('未提交，仅在当前窗口暂存。切换项目或关闭窗口后清除。','Unsubmitted. Kept in this window only until you switch projects or close the window.')}}</p>
          <UiButton type="submit" :disabled="busy || (!slot && !wholePage) || !message.trim()">{{t('添加批注','Add note')}}</UiButton>
        </form>
        <p v-if="cancelled" role="status">{{t('已取消，批注内容仍保留。','Cancelled. Your note is still here.')}}</p>
        <p v-if="failure" role="alert">{{t('操作未完成。请刷新以核对记录。','Not completed. Refresh to check the notes.')}}</p>
        <p v-if="saved" role="status" class="success">{{t('已保存到项目批注，未自动发送。','Note saved for this project. It has not been sent.')}}</p>
        <header class="bar"><h3>{{t('批注记录','Review notes')}}</h3>
          <UiButton variant="quiet" :disabled="busy" @click="refresh">{{t('刷新','Refresh')}}</UiButton></header>
        <p v-if="disconnected" class="hint">{{t('记录可能已过期，请刷新。','These records may be stale. Refresh to check.')}}</p>
        <p v-else-if="expandedQueue" class="hint">{{t('已展开历史，刷新后回到最新状态。','History expanded. Refresh for the latest status.')}}</p>
        <ul v-if="items.length">
          <li v-for="item in items" :key="item.reviewId" :data-review-status="item.status">
            <strong>{{item.slot || t('整页批注','Whole page')}}</strong>
            <span v-if="item.status==='resolved'" :class="{success:item.resolutionCurrent && !disconnected && !expandedQueue}">
              {{item.resolutionCurrent && !disconnected && !expandedQueue?t('已核销 · 当前回执','Resolved · current receipt'):t('已核销 · 历史记录','Resolved · historical')}}
            </span>
            <span v-else>{{t('待处理','Open')}}</span>
            <p>{{item.message}}</p>
            <code v-if="expert">{{item.reviewId}}</code>
          </li>
        </ul>
        <p v-else-if="!busy&&!failure">{{t('暂无批注。','No notes yet.')}}</p>
        <UiButton v-if="cursor" variant="secondary" :disabled="busy" @click="pull(true)">{{t('加载更多','Load more')}}</UiButton>
        <ReviewChecks :report="expandedQueue || disconnected?undefined:validation"/>
        <RouterLink to="/connect">{{t('返回工作区，复制交接内容','Return to Workspace to copy a handoff')}}</RouterLink>
      </aside>
    </template>
  </ReviewLayout>
</template>
<style scoped>
.structure{font-size:.9rem;margin:0;color:var(--ui-text-secondary);inline-size:fit-content;max-inline-size:100%}
.imported-note{font-size:.875rem;line-height:1.55;background:var(--accent-wash);color:var(--ui-text-primary);padding:.65rem .85rem;margin:0;border-radius:var(--ui-control-radius)}
.imported-note strong{display:block;margin-block-end:.15rem}
.jump-note{display:none}
@media(max-width:63.99rem){
  .jump-note{display:block;text-align:left;border:0;border-radius:var(--ui-control-radius);background:var(--accent-wash);color:var(--ui-brand);padding:.55rem .75rem}
  .canvas .wireframe{min-block-size:0}
  .wire-row button{min-height:3rem}
}
.review-head,.controls{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem}
.review-head{margin-block-end:1rem;padding-block-end:1rem;border-block-end:1px solid var(--rule)}
.review-head h1,.queue h2,.review-head p{margin:0}
.review-area,.queue{min-inline-size:0;display:grid;align-content:start;gap:.875rem}
.queue{border-inline-start:1px solid var(--rule);padding-inline-start:1.25rem}
.review-area select,.queue select,.queue textarea{padding:.4rem .6rem;border-radius:var(--ui-control-radius);border:1px solid var(--ui-border-default);background:var(--ui-bg-surface);max-inline-size:100%}
.queue textarea{resize:vertical}
@media (max-width:63.99rem){
  .queue{border-inline-start:0;padding-inline-start:0;padding-block-start:1rem;border-block-start:1px solid var(--rule)}
}
.queue,.queue form,.queue label,.queue li{display:grid;gap:.75rem}
.queue h2{font-size:1.1rem}
.queue ul{padding:0;margin:0;list-style:none}
.queue li{border-top:1px solid var(--ui-border-subtle);padding-block:1rem;overflow-wrap:anywhere}
.queue p{margin:0;overflow-wrap:anywhere}
.queue .success{color:var(--ui-success)}
.controls{justify-content:flex-start}
.controls label{min-inline-size:0;max-inline-size:100%;display:flex;align-items:center;gap:.4rem;flex-wrap:wrap}
.controls select{min-inline-size:0}
[data-review-file]{font:.8125rem/1.5 var(--ui-mono);color:var(--ui-text-secondary);white-space:normal;overflow-wrap:anywhere}
select,textarea{font:inherit;min-height:2.5rem;color:var(--ui-text-primary);background:var(--ui-bg-canvas);border:1px solid var(--ui-border-default);border-radius:.55rem;padding:.5rem}
textarea{width:100%;resize:vertical}
.hint,.review-head p,[role=status]{color:var(--ui-text-secondary);font-size:.84rem}
.canvas{padding:1rem;background-color:var(--wash);background-image:radial-gradient(var(--ui-border-subtle) 1px,transparent 1px);background-size:1rem 1rem;border-radius:.65rem;overflow:auto}
.canvas>*{display:block;width:100%;margin-inline:auto;border:none;min-block-size:28rem}
.canvas[data-width=tablet]>*{max-inline-size:42rem}
.canvas[data-width=phone]>*{max-inline-size:23.5rem}
.canvas .wireframe{display:flex;flex-direction:column;gap:.75rem}
.wire-row{display:flex;align-items:stretch;gap:.625rem;flex:1}
.wire-row button{min-height:3rem;flex:1 1 0}
@media(min-width:64rem){.canvas .wireframe{min-block-size:18rem}.wire-row button{min-height:4.25rem}}
.canvas[data-width=phone] .wire-row{flex-direction:column}
@media (max-width:40rem){.wire-row{flex-direction:column}}
.wireframe button{background:var(--ui-bg-surface);color:var(--ui-text-secondary);border:1px dashed var(--ui-border-default);border-radius:.4rem;overflow-wrap:anywhere}
.wireframe button[aria-pressed=true]{border:2px solid var(--ui-brand);color:var(--ui-brand);background:var(--accent-wash)}
@media (prefers-reduced-motion:no-preference){
  @keyframes settle {from{opacity:.6;transform:translateY(4px)}}
  .jump-note strong{display:inline-block}
  .jump-note strong,.wire-row button[aria-pressed=true],.canvas[data-width=phone] > *, .queue li {animation:settle var(--ui-spring-md) ease-out}
}
</style>
