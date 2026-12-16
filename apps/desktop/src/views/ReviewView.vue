<script setup lang="ts">
import {computed, ref} from 'vue'
import ReviewLayout from '../ui-gen/review.layout.vue'
import {expert, t} from '../preferences'
import {context, pageId, project, selectedPage} from '../host'
import ProjectPreview from '../components/ProjectPreview.vue'
import WorkbenchModeBar from '../workbench/WorkbenchModeBar.vue'
import {useSharedPreview} from '../review/useSharedPreview'
import ReviewCanvas from '../review/ReviewCanvas.vue'
import ReviewTimeline from '../review/ReviewTimeline.vue'
import {useReviewNotes} from '../review/useReviewNotes'

const {viewport} = useSharedPreview()
const timeline = ref<InstanceType<typeof ReviewTimeline>>()
const notes = useReviewNotes()
const openNotes = computed(() => {
  const {queue} = notes
  if (queue.busy || queue.cursor || queue.disconnected) return
  return queue.items.filter(item => item.pageId === pageId.value && item.status === 'open').length
})
const pageChoices = computed(() => {
  const pages = project.value?.pages ?? []
  const counts = new Map<string, number>()
  for (const page of pages) counts.set(page.title, (counts.get(page.title) ?? 0) + 1)
  return pages.map(page => ({
    id: page.id,
    label: counts.get(page.title) === 1 ? page.title : page.title + ' · ' + (page.view || page.id),
  }))
})
</script>

<template>
  <WorkbenchModeBar :open-notes="openNotes"/>
  <p class="hint">{{t('选择页面或区块，标出希望修改的地方。','Choose a page or section and describe what needs to change.')}}</p>
  <ReviewLayout>
    <template #preview-host>
      <section class="review-area" :aria-label="t('结构预览','Structure preview')">
        <div class="bar">
          <label>{{t('项目页面','Page')}}
            <select v-model="pageId" data-review-page :disabled="notes.queue.busy">
              <option v-for="entry in pageChoices" :key="entry.id" :value="entry.id">{{entry.label}}</option>
            </select>
          </label>
          <code v-if="selectedPage?.view" data-review-file>{{selectedPage.view}}</code>
        </div>
        <p v-if="selectedPage?.imported" id="imported-note" data-preview-imported>
          <strong>{{t('导入页仅支持结构批注。','Imported pages support structure review only.')}}</strong>
          {{t('完成源码绑定并构建后，可在受管页连接本机实景预览。','After binding the source and building, you can connect a local preview on managed pages.')}}
          {{t('查看运行效果，请在你已启动且信任的 Vue 或 Nuxt 应用中打开实际路由，不要使用简报推断的路径。','To check the result, open the actual route in your trusted running Vue or Nuxt app, not the path inferred in the brief.')}}
        </p>
        <ReviewCanvas v-model="viewport" :notes="notes" @annotate="timeline?.focusNote()"/>
        <code v-if="expert && context">{{context.view}} · {{context.rev}}</code>
        <ProjectPreview v-if="selectedPage && !selectedPage.imported && !project?.readOnly"
          :viewport="viewport" :slots="notes.targets.slots" :editing="!!notes.targets.message || notes.queue.busy"
          @select="notes.selectSlot"/>
      </section>
    </template>
    <template #review-panel>
      <ReviewTimeline ref="timeline" :notes="notes"/>
    </template>
  </ReviewLayout>
</template>

<style scoped>
.hint {margin-block-end:.75rem}
.hint,code {color:var(--ui-text-secondary);font-size:var(--small)}
.review-area {display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem}
label {display:flex;align-items:center;gap:.625rem;max-inline-size:100%;white-space:nowrap}
select {padding:.45rem .65rem;background:var(--paper);border:1px solid var(--ui-border-default);border-radius:var(--ui-control-radius)}
[data-preview-imported] {font-size:.875rem;background:var(--accent-wash);color:var(--ui-text-primary);padding:.75rem;margin:0;border-radius:var(--ui-control-radius)}
[data-preview-imported] strong {display:block}
</style>
