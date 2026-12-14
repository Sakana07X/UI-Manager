<script setup lang="ts">
import {computed, shallowRef, watch} from 'vue'
import {UiToolbar, UiBadge} from '@ui-manager/components'
import {context, contextFailed, pageId, project, selectedPage} from '../host'
import {t} from '../preferences'
import ToolIcon from '../components/ToolIcon.vue'
import {studio} from '../workbench/bridge'
import type {DocumentState, Page, Row} from '../workbench/model'
import type {ReviewNotes} from './useReviewNotes'

const {notes} = defineProps<{notes: ReviewNotes}>()
const {targets, queue} = notes
const viewport = defineModel<string>({required: true})
defineEmits<{annotate: []}>()
const devices = computed(() => [
  {id:'desktop', label:t('桌面','Desktop'), width:1280},
  {id:'tablet', label:t('平板','Tablet'), width:768},
  {id:'phone', label:t('手机','Phone'), width:375},
])
const device = computed(() => devices.value.find(item => item.id === viewport.value)!)
const pages = shallowRef<Page[]>([])
const layout = computed(() => Object.values(pages.value.find(page => page.id === pageId.value)?.regions ?? {}).flat())
watch([() => project.value?.revision, () => project.value?.readOnly, () => project.value?.ready], async (_, _previous, cleanup) => {
  pages.value = []
  if (!project.value?.ready || project.value.readOnly) return
  let current = true
  cleanup(() => { current = false })
  try {
    const doc = await studio('studio read', {}) as DocumentState
    if (current && Array.isArray(doc.draft.pages)) pages.value = doc.draft.pages
  } catch {
    // Context still provides selectable slots when layout details are unavailable.
  }
}, {immediate:true})

function spans(row?: Row) {
  if (!row) return
  if (viewport.value === 'desktop') return row.blocks.map(block => block.span)
  const tablet = row.tabletGrid ?? (row.grid.split('+').every(span => Number(span) <= 6) ? '6+6' : '12')
  const pattern = (viewport.value === 'tablet' ? tablet : row.mobileGrid ?? '12').split('+').map(Number)
  return row.blocks.map((_, i) => i === row.blocks.length - 1
    ? 12 - pattern.slice(0, i % pattern.length).reduce((sum, n) => sum + n, 0)
    : pattern[i % pattern.length])
}
const rows = computed(() => {
  const list = targets.rows.map(ids => {
    const row = layout.value.find(row => row?.blocks?.length === ids.length && row.blocks.every((block,i) => block.id === ids[i]))
    const columns = viewport.value === 'desktop' ? row?.columns : undefined
    return {ids, columns, widths: columns ? undefined : spans(row), overlay:false}
  })
  if (targets.overlays.length) list.push({ids:targets.overlays, columns:undefined, widths:undefined, overlay:true})
  return list
})
</script>

<template>
  <div class="bar">
    <h2 class="structure" data-review-structure tabindex="-1" :aria-describedby="selectedPage?.imported?'imported-note':undefined">
      {{t('结构线框 · 非实景画面','Layout wireframe · not a live view')}}
    </h2>
    <div class="actions">
      <UiToolbar :label="t('设备视口','Device viewport')">
        <button v-for="item in devices" :key="item.id" type="button" class="device"
          :aria-pressed="viewport===item.id" @click="viewport=item.id">
          <i aria-hidden="true" :class="item.id"/>{{item.label}}
        </button>
      </UiToolbar>
      <select v-model="viewport" :aria-label="t('宽度','Width')">
        <option v-for="item in devices" :key="item.id" :value="item.id" :aria-label="item.label">{{item.width}} px</option>
      </select>
    </div>
  </div>
  <p v-if="contextFailed" role="alert">{{t('读取失败，请刷新页面。','Could not read the page. Refresh to try again.')}}</p>
  <p v-if="context && !context.complete">{{t('仅展示上下文返回的部分区块。','Showing a partial page from the current context.')}}</p>
  <div v-if="project?.readOnly" role="status">{{t('只读项目，保留批注记录。','Read-only project. Existing notes available.')}}</div>
  <div v-else-if="!context && !contextFailed" role="status">{{t('正在读取页面结构…','Reading page structure…')}}</div>
  <div v-else-if="context && !targets.slots.length" role="status">{{t('当前页面没有可定位的区块，可改为整页批注。','No addressable sections. Add a page note instead.')}}</div>
  <div v-else-if="context" class="canvas" :data-width="viewport">
    <div :key="pageId" class="wireframe">
      <div class="ruler"><UiBadge tone="brand">{{device.width}} px</UiBadge></div>
      <div v-for="row in rows" :key="row.ids[0]" class="wire-row" :class="{tracks:row.columns}"
        :style="{'--tracks':row.columns?.join(' ')}">
        <strong v-if="row.overlay">{{t('浮层','Overlays')}}</strong>
        <button v-for="(key,i) in row.ids" :key="key" type="button"
          :style="{gridColumn:row.columns ? 'auto' : 'span '+(row.widths?.[i] ?? 12)}"
          :aria-pressed="targets.target===key" :aria-label="key" :aria-describedby="'marks-'+key"
          :disabled="queue.busy" @click="notes.selectSlot(key)">
          <span class="bar">
            <strong><ToolIcon v-if="targets.target===key" name="check"/> {{key}}</strong>
            <small v-if="row.columns">{{row.columns[i]}}</small>
            <small v-else-if="row.widths">{{row.widths[i]}} / 12</small>
          </span>
          <span class="marks" :id="'marks-'+key">
            <i aria-hidden="true"/>
            <UiBadge v-if="targets.drafts?.has(key)" tone="warning">{{t('草稿','Draft')}}</UiBadge>
            <UiBadge v-if="notes.counts.has(key)" tone="info"><ToolIcon name="review" size="1em"/> {{notes.counts.get(key)}} {{t('条',notes.counts.get(key)===1?'note':'notes')}}</UiBadge>
          </span>
        </button>
      </div>
      <p v-if="rows.some(row => !row.overlay && !row.columns && !row.widths)">{{t('缺少列宽的区块按顺序单列展示。','Sections without widths appear in a single column.')}}</p>
    </div>
    <footer class="bar">
      <span>{{t('当前批注','Target')}} · <strong>{{targets.target || t('整页','Whole page')}}</strong></span>
      <span v-if="notes.counts.has('')">{{t('整页批注','Whole page')}} · {{notes.counts.get('')}}</span>
      <span v-if="queue.cursor">{{t('仅统计已加载批注','Counts include loaded notes only')}}</span>
      <button v-if="targets.target" type="button" class="jump-note" :disabled="queue.busy" @click="$emit('annotate')">
        {{t('批注当前区块','Annotate section')}} · <strong>{{targets.target}}</strong> <ToolIcon name="arrow-right"/>
      </button>
    </footer>
  </div>
</template>

<style scoped>
.actions {gap:.5rem;font-size:var(--small)}
.device,select,.jump-note {
  display:flex;align-items:center;gap:.375rem;min-block-size:2.5rem;padding:.4rem .55rem;
  background:var(--paper);border:1px solid var(--rule);border-radius:var(--ui-control-radius)
}
select {border-color:var(--ui-border-default)}
.device i {inline-size:1rem;block-size:.7rem;border:1.5px solid currentColor;border-radius:.15rem}
.device .tablet {inline-size:.8rem;block-size:1rem}
.device .phone {inline-size:.6rem;block-size:1rem}
.canvas {
  background-color:var(--wash);background-image:radial-gradient(var(--ui-border-subtle) 1px,transparent 1px);
  background-size:.875rem .875rem;border-radius:var(--panel-radius);border:1px solid var(--rule);padding:1rem
}
.wireframe {display:grid;gap:.625rem;margin-inline:auto;max-inline-size:1280px;container-type:inline-size}
[data-width=tablet] .wireframe {inline-size:80%;max-inline-size:768px}
[data-width=phone] .wireframe {max-inline-size:375px;inline-size:65%}
.ruler {display:flex;gap:.625rem;align-items:center;font:var(--ui-caption) var(--ui-mono);color:var(--ui-text-secondary)}
.ruler::before,.ruler::after {
  content:"";flex:1;block-size:.5rem;border-inline:1px solid var(--ui-border-default);
  background:repeating-linear-gradient(to right,var(--ui-border-default) 0 1px,transparent 1px 8px) left bottom / auto 55% no-repeat;
  border-block-end:1px solid var(--ui-border-default)
}
.wire-row {display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:.625rem}
.tracks {grid-template-columns:var(--tracks);min-inline-size:0}
@container (inline-size < 37rem) {
  .tracks {grid-template-columns:minmax(0,1fr)}
}
.wire-row > strong {grid-column:1/-1}
.wire-row button {
  display:grid;align-content:space-between;gap:.375rem;min-block-size:4.5rem;padding:.625rem;
  background:var(--paper);border:1px solid var(--ui-border-default);border-radius:var(--ui-control-radius);text-align:start
}
.wire-row .bar {gap:.25rem}
.wire-row small {color:var(--ui-text-secondary);font-variant-numeric:tabular-nums}
.marks {display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.marks i {flex:1;max-inline-size:42%;height:.875rem;border-block:.3rem solid var(--rule)}
button:enabled:hover,button:enabled:focus-visible,button:enabled:active {border-color:var(--ui-brand)}
button[aria-pressed=true] {background:var(--ui-brand-subtle);color:var(--ui-brand);border-color:currentColor}
.wire-row button[aria-pressed=true] {box-shadow:inset 0 0 0 1px currentColor}
[aria-pressed=true] .marks i {border-color:currentColor;opacity:.4}
footer,p {font-size:var(--small);color:var(--ui-text-secondary)}
footer {margin-block-start:1rem}
footer strong,.jump-note {color:var(--ui-brand)}
.jump-note {display:none}
@media(max-width:1023px) {
  .jump-note {display:block}
  footer:has(.jump-note) > span:first-child {display:none}
}
@media(max-width:639px) {
  .canvas {padding:.625rem}
  .canvas[data-width] .wireframe {inline-size:100%}
  .wire-row {gap:.375rem}
  .wire-row button {padding:.5rem;min-block-size:4rem}
  .device {padding:.375rem}
}
</style>
