<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch} from 'vue'
import {UiBadge, UiButton} from '@ui-manager/components'
import {expert, t} from '../preferences'
import {pageId, project, writing} from '../host'
import ReviewChecks from '../components/ReviewChecks.vue'
import ToolIcon from '../components/ToolIcon.vue'
import type {ReviewNotes} from './useReviewNotes'
import type {Note} from '../views/ReviewTransport'

import {blockTitle} from '../workbench/model'
const {notes,titles} = defineProps<{notes: ReviewNotes;titles:Map<string,string>}>()
const title=(id:string)=>titles.get(id) ?? blockTitle({id})
const {targets, queue} = notes
const editor = ref<HTMLTextAreaElement>()
const records=ref<HTMLOListElement>()
defineExpose({focusNote() {
  if(editor.value)return editor.value.focus()
  void nextTick(()=>records.value?.querySelector('.target')?.scrollIntoView({block:'nearest'}))
}})
function current(item: Note) {
  return item.resolutionCurrent && !queue.disconnected && !queue.expandedQueue
}

function redactPaths(text: string) {
  // A path can include spaces. Omit the rest of that line rather than guessing its end.
  const path = /(?:file:\/\/|[a-z]:[\\/]|\\\\|\.\.[\\/]|(?<![\w.-])[\\/]).*/gi
  const link = /(https?:\/\/(?:(?!file:\/\/|[a-z]:[\\/]|\/\/|\.\.[\\/])[^\s\\,;|<>“”，。；])+)/i
  return text.split(link)
    .map((part, index) => index % 2 ? part : part.replace(path, t('[路径已隐藏]','[path hidden]')))
    .join('')
}
const handoff = computed(() => {
  const id = pageId.value
  const open = queue.items.filter(item => item.status === 'open' && item.pageId === id).slice(0, 5)
  if (!open.length || !project.value || !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,119}$/.test(id)) return ''
  return [
    redactPaths(project.value.name) + ' · ' + id,
    ...open.map((item, index) => (index + 1) + '. ' + redactPaths(item.message)),
    'ui-manager review pull --page ' + id + ' --json',
    'ui-manager check --page ' + id + ' --json',
  ].join('\n')
})
const feedback = ref<'copied'|'manual'>()
let copyToken = 0
function clearCopy() {
  copyToken++
  feedback.value = undefined
}
watch([() => project.value?.id, () => project.value?.revision, pageId, () => queue.items,
  () => queue.cancelled, handoff], clearCopy, {flush:'sync', deep:true})
onDeactivated(clearCopy)
onBeforeUnmount(clearCopy)
async function copyHandoff() {
  const text = handoff.value
  if (!text) return
  clearCopy()
  const token = copyToken
  try {
    await navigator.clipboard.writeText(text)
    if (token === copyToken) feedback.value = 'copied'
  } catch {
    if (token === copyToken) feedback.value = 'manual'
  }
}
</script>

<template>
  <aside class="queue" :aria-label="t('批注面板','Review panel')">
    <form v-if="!project?.readOnly" @submit.prevent="notes.add">
      <header class="bar">
        <h2>{{t('添加批注','Add a note')}}</h2>
        <UiBadge v-if="targets.target!==undefined" :tone="targets.target?'brand':'info'">
          {{targets.target?t('区块批注','Section note'):t('整页批注','Whole page')}}
        </UiBadge>
      </header>
      <label>{{t('区块','Section')}}
        <select v-model="targets.target" :disabled="queue.busy">
          <option value="">{{t('整页批注','Whole page')}}</option>
          <option v-for="key in targets.slots" :key="key" :value="key">{{title(key)}}</option>
        </select>
      </label>
      <small v-if="targets.drafts?.has('') && targets.target">{{t('整页批注有未提交草稿。','You have a whole-page draft.')}}</small>
      <div class="bar">
        <label for="note">{{t('批注内容','Note')}}</label>
        <small>{{targets.message.length}} / 320</small>
      </div>
      <textarea id="note" ref="editor" v-model="targets.message" :aria-describedby="targets.message?'draft-hint':undefined"
        :placeholder="t('描述需要调整的地方…','What would you change?')" rows="3" required maxlength="320" :disabled="queue.busy || targets.target===undefined"
        @input="queue.saved=false;queue.cancelled=false"></textarea>
      <p v-if="targets.message" id="draft-hint" data-note-draft>
        {{t('未提交，仅在当前窗口暂存。切换项目或关闭窗口后清除。','Unsubmitted. Kept in this window only until you switch projects or close the window.')}}
      </p>
      <UiButton type="submit" :disabled="writing || queue.busy || targets.target===undefined || !targets.message.trim()">
        <ToolIcon name="plus"/>{{t('添加批注','Add note')}}
      </UiButton>
    </form>
    <p v-if="queue.cancelled" role="status">{{t('已取消，批注内容仍保留。','Cancelled. Your note is still here.')}}</p>
    <p v-if="queue.failure" role="alert">{{t('操作未完成。请刷新以核对记录。','Not completed. Refresh to check the notes.')}}</p>
    <p v-if="queue.saved" role="status" class="success">{{t('已保存到项目批注，未自动发送。','Note saved for this project. It has not been sent.')}}</p>
    <header class="bar">
      <h2>{{t('批注记录','Review notes')}} <UiBadge aria-hidden="true">{{queue.items.length}}{{queue.cursor?'+':''}}</UiBadge></h2>
      <UiButton variant="quiet" :disabled="queue.busy" @click="notes.refresh">
        <ToolIcon name="refresh"/>{{t('刷新','Refresh')}}
      </UiButton>
    </header>
    <p v-if="queue.disconnected" role="status" class="warning">{{t('记录可能已过期，请刷新。','These records may be stale. Refresh to check.')}}</p>
    <p v-else-if="queue.expandedQueue">{{t('已展开历史，刷新后回到最新状态。','History expanded. Refresh for the latest status.')}}</p>
    <div v-if="handoff" class="handoff">
      <UiButton variant="secondary" data-copy-review-handoff @click="copyHandoff">
        {{t('复制待处理批注给 Agent','Copy open notes for agent')}}
      </UiButton>
      <small role="status">{{ feedback==='manual' ? t('请手动复制下方内容。','Copy the text below manually.')
        : feedback==='copied' ? t('已复制，未发送。','Copied. Nothing sent.')
        : t('最多复制前 5 条和复查命令，不自动发送。','Copies up to 5 notes and check commands. Nothing is sent.') }}</small>
      <textarea v-if="feedback==='manual'" readonly rows="6" :aria-label="t('待处理批注和复查命令','Open notes and check commands')"
        :value="handoff" @focus="($event.target as HTMLTextAreaElement).select()"></textarea>
    </div>
    <ol ref="records" v-if="queue.items.length">
      <li v-for="item in queue.items" :key="item.reviewId" :data-review-status="item.status" :class="{target:(item.slot ?? '')===targets.target}">
        <div class="bar">
          <strong>{{item.slot ? title(item.slot) : t('整页批注','Whole page')}}</strong>
          <UiBadge v-if="item.status==='resolved'" :tone="current(item)?'success':'neutral'">
            {{current(item)?t('已核销 · 当前版本','Resolved · current version'):t('已核销 · 历史版本','Resolved · historical')}}
          </UiBadge>
          <UiBadge v-else tone="warning">{{t('待处理','Open')}}</UiBadge>
        </div>
        <p>{{item.message}}</p>
        <code v-if="expert">{{item.reviewId}}</code>
      </li>
    </ol>
    <p v-else-if="!queue.busy && !queue.failure" class="empty"><ToolIcon name="review"/> {{t('暂无批注。','No notes yet.')}}</p>
    <UiButton v-if="queue.cursor" variant="secondary" :disabled="queue.busy" @click="notes.more">{{t('加载更多批注','Load more notes')}}</UiButton>
    <ReviewChecks :report="queue.expandedQueue || queue.disconnected ? undefined : queue.validation"/>
    <RouterLink to="/connect">{{t('返回工作区，复制交接内容','Return to Workspace to copy a handoff')}}</RouterLink>
  </aside>
</template>

<style scoped>
.queue,form,label,li {display:grid;grid-template-columns:minmax(0,1fr);gap:.625rem}
.queue {font-size:.875rem;gap:.75rem}
.handoff {display:grid;gap:.375rem;min-inline-size:0}
.handoff button {white-space:normal}
form,li,.empty {padding:.75rem;border:1px solid var(--rule);border-radius:var(--panel-radius);background:var(--paper)}
select,textarea {padding:.5rem .625rem;border:1px solid var(--ui-border-default);border-radius:var(--ui-control-radius);background:var(--ui-bg-canvas);min-height:2.5rem}
textarea {resize:vertical;inline-size:100%}
.bar {gap:.5rem}
p,small,code {color:var(--ui-text-secondary);margin:0;font-size:var(--small)}
[role=alert] {color:var(--ui-danger)}
.success {color:var(--ui-success)}
.warning {color:var(--ui-warning)}
.empty {display:flex;gap:.5rem;align-items:center;justify-content:center}
ol {list-style:none;margin:0 0 0 .375rem;padding-inline-start:1rem;border-inline-start:1px solid var(--ui-border-default)}
li {position:relative;gap:.375rem}
li.target {border-color:var(--ui-brand)}
li + li {margin-block-start:.75rem}
li::before {
  content:"";position:absolute;inset-inline-start:calc(-1rem - 6px);inset-block-start:1.125rem;
  inline-size:9px;block-size:9px;background:var(--ui-warning);border-radius:50%
}
li[data-review-status=resolved]::before {background:var(--ui-border-default)}
li p {color:var(--ui-text-primary);font-size:.875rem;white-space:pre-wrap}
:deep([data-review-check] > strong) {
  justify-self:start;font-size:var(--small);padding:.25rem .625rem;border-radius:var(--ui-control-radius);
  color:var(--ui-text-secondary);background:var(--wash)
}
:deep([data-review-check=blocked] > strong) {color:var(--ui-danger);background:var(--ui-danger-subtle)}
:deep([data-review-check=pass] > strong) {color:var(--ui-success);background:var(--ui-success-subtle)}
:deep(:is([data-review-check=stale],[data-review-check=incomplete]) > strong) {color:var(--ui-warning);background:var(--ui-warning-subtle)}
</style>
