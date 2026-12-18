<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {project as workspace} from '../host'
import type {ReviewNotes} from '../review/useReviewNotes'
import { useStudioLanguage } from './language'
import { blockTitle, slots, type Block, type DocumentState, type Draft, type Page, type Row } from './model'
import CanvasWireframe from './CanvasWireframe.vue'

const { t } = useStudioLanguage()
const props = defineProps<{
  planning:boolean; imported:boolean; view?:string
  notes?:ReviewNotes; width:number; guides:boolean; shell:boolean
  draft?:Draft; page:Page; project?:DocumentState; colors?:Record<string,string>; canvasTheme:'dark'|'light'; active:string
}>()
const emit=defineEmits<{edit:[id:string]; navigate:[id:string]}>()
const frame=ref<HTMLElement>()
const available=ref(0)
const scale=computed(()=>Math.min(1,available.value/props.width))
const source=computed(()=>new Map(Object.entries(props.project?.slotSummaries?.[props.page.id]?.slots ?? {})))
const pages=computed(()=>props.notes ? workspace.value?.pages ?? [] : props.draft?.pages ?? [])
const index=computed(()=>pages.value.findIndex(p=>p.id===props.page.id))
const navigation=computed(()=>{
  const start=Math.max(0,index.value-2)
  return pages.value.slice(start,start+5)
})
const overlays=computed(()=>props.page.overlays.map(({id})=>({
  id, triggers:slots(props.page).filter(b=>b.interactions?.some(a=>a.target==='overlay:'+id)),
})))
function reveal(id:string) {
  if(!id)return
  const block=frame.value?.querySelector('[data-canvas-block="'+CSS.escape(id)+'"]')
  block?.scrollIntoView({block:'nearest',inline:'nearest',
    behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
}
defineExpose({reveal})
let resize=0
const observer=new ResizeObserver(([entry])=>{
  cancelAnimationFrame(resize)
  if(entry?.contentRect.width)resize=requestAnimationFrame(()=>{available.value=entry.contentRect.width})
})
onMounted(()=>{
  available.value=frame.value!.clientWidth
  observer.observe(frame.value!)
})
onUnmounted(()=>{
  observer.disconnect()
  cancelAnimationFrame(resize)
})
const css=computed(()=>({
  '--canvas-width':props.width+'px',
  '--scale':scale.value || 1,
  '--ui-gap':({compact:'.75rem',comfortable:'1rem',spacious:'1.25rem'} as Record<string,string>)[props.draft?.density ?? 'comfortable'],
  '--ui-body':({'tool-compact':'.875rem','app-balanced':'1rem','editorial-spacious':'1.125rem'} as Record<string,string>)[props.draft?.typography ?? 'app-balanced'],
  colorScheme:props.canvasTheme,
  ...props.colors,
}))
function caption(block:Block) {
  const title=blockTitle(block,source.value.get(block.id))
  const count=props.notes?.counts.get(block.id)
  return count ? title+t('，'+count+' 条待处理批注',', '+count+' open notes') : title
}
function tracks(row:Row) {
  if (props.width>=1024 && row.columns) return row.columns.join(' ')
}
function span(row:Row,i:number) {
  if (props.width>=1024) return row.blocks[i]!.span
  const pattern = props.width<640 ? row.mobileGrid ?? '12' :
    row.tabletGrid ?? (['4+4+4','3+6+3','6+6'].includes(row.grid) ? '6+6' : '12')
  const parts = pattern.split('+').map(Number)
  const column = i % parts.length
  const remaining = 12 - parts.slice(0,column).reduce((sum,n)=>sum+n,0)
  return i===row.blocks.length-1 ? remaining : parts[column]
}
</script>

<template>
  <div ref="frame" class="studio-frame" :data-canvas-theme="canvasTheme" :style="css"
      role="region" :aria-label="t('页面结构预览','Layout preview')">
      <div class="studio-canvas" :data-viewport-width="width">
        <header v-if="shell" data-app-shell>
          <span v-if="width<640" data-hamburger aria-hidden="true">☰</span>
          <span v-else>{{project?.projectName ?? workspace?.name}}</span>{{page.title}}
        </header>
        <div class="body">
          <nav v-if="shell && width>=640" class="nav" aria-labelledby="nearby-pages">
            <span id="nearby-pages">{{t('相邻页示意','Nearby pages preview')}}</span>
            <button v-for="item in navigation" :key="item.id" type="button" :disabled="notes?.queue.busy" :aria-current="item.id===page.id?'page':undefined"
              :title="item.title" @click="emit('navigate',item.id)">{{item.title}}</button>
          </nav>
          <div class="layout">
            <div v-if="guides" class="guides" data-grid-guides aria-hidden="true"><i v-for="n in 12" :key="n"/></div>
            <div v-for="row in Object.values(page.regions).flat()" :key="row.blocks[0]!.id"
              class="studio-preview-row" :style="{gridTemplateColumns:tracks(row)}">
              <button v-for="(block,i) in row.blocks" :key="block.id" type="button" :disabled="notes?.queue.busy" :data-canvas-block="block.id"
                :aria-label="caption(block)"
                :style="{gridColumn:tracks(row)?'auto':'span '+span(row,i)}" :aria-pressed="active===block.id" @click="emit('edit',block.id)">
                <CanvasWireframe :block="block" :summary="source.get(block.id)"
                  :size="(tracks(row) && row.columns?.[i]?.replace('minmax(0,1fr)','1fr')) || span(row,i)+'/12'" :planning="planning" :imported="imported" :view="view"
                  :count="notes?.counts.get(block.id)" :draft="notes?.targets.drafts?.has(block.id)"/>
              </button>
            </div>
          </div>
        </div>
        <div v-if="overlays.length" class="studio-line overlays">
          <span v-for="o in overlays" :key="o.id" :class="{linked:o.triggers.some(b=>b.id===active)}">
            <button type="button" :disabled="notes?.queue.busy" :data-canvas-block="o.id" :aria-pressed="active===o.id" @click="emit('edit',o.id)">
              {{t('浮层','Overlay')}} · {{o.id}} {{notes?.counts.get(o.id)}}
            </button>

            <button v-for="b in o.triggers" :key="b.id" type="button" :disabled="notes?.queue.busy" @click="emit('edit',b.id)">← #{{b.id}}</button>
          </span>
        </div>
      </div>
    </div>
    <code v-if="view && !imported" class="view">{{view}}</code>
    <div class="studio-line pager">
      <button type="button" :disabled="notes?.queue.busy || index<=0" :aria-label="t('上一页','Previous page')" @click="emit('navigate',pages[index-1]!.id)">←</button>
      <output>{{page.title}} · {{index+1}} / {{pages.length}}</output>
      <button type="button" :disabled="notes?.queue.busy || index>=pages.length-1" :aria-label="t('下一页','Next page')" @click="emit('navigate',pages[index+1]!.id)">→</button>
    </div>
</template>

<style scoped>
.pager {font-size:var(--small);justify-content:center}
.pager output {text-align:center; flex:1}
.studio-frame {
  overflow-x:auto; scrollbar-width:thin; background:var(--ui-bg-canvas);
  color:var(--ui-text-primary);
  border:1px solid var(--ui-border-subtle); border-radius:var(--ui-control-radius)
}
:root[data-theme="light"] .studio-frame[data-canvas-theme="dark"],
:root[data-theme="dark"] .studio-frame[data-canvas-theme="light"] {
  --ui-bg-canvas:Canvas; --ui-bg-surface:Field; --ui-bg-subtle:ButtonFace; --ui-text-primary:CanvasText; --ui-text-secondary:FieldText;
  --ui-border-default:ButtonBorder; --ui-border-subtle:ButtonBorder; --ui-border-strong:LinkText;
  --ui-brand:LinkText; --ui-brand-subtle:color-mix(in oklab,LinkText 12%,Canvas)
}
.studio-canvas {
  /* Native zoom scales the occupied height with the canvas, including after text wraps. */
  zoom:var(--scale); margin-inline:auto; inline-size:var(--canvas-width); color:var(--ui-text-primary);
  font-size:max(var(--ui-body), .8rem / var(--scale)); --space:max(var(--ui-gap), .42rem / var(--scale))
}
header,.nav {background:var(--ui-bg-surface); padding:var(--space)}
header {display:flex; align-items:center; gap:.65em; border-bottom:1px solid var(--ui-border-subtle); font-weight:600}
header span {color:var(--ui-text-secondary); font-size:.9em}
.body {display:flex}
.nav {display:grid; grid-template-columns:minmax(0,1fr); align-content:start; gap:.45em; inline-size:18%; border-inline-end:1px solid var(--ui-border-subtle)}
.nav span {font-size:.85em; text-align:center; color:var(--ui-text-secondary)}
.nav button {overflow:hidden; white-space:nowrap; text-overflow:ellipsis; padding:.25em; font-size:.85em; background:transparent; border-color:transparent}
.nav button[aria-current] {background:var(--ui-brand-subtle); color:var(--ui-brand)}
.view {font-size:var(--ui-caption); color:var(--ui-text-secondary)}
.overlays {padding:var(--space); font-size:.9em}
.overlays span {padding:.3em; border:1px solid var(--ui-border-default); border-radius:.4em}
.overlays button {background:var(--ui-bg-surface); padding:.25em; margin-inline-start:.25em}
.linked {color:var(--ui-brand); background:var(--ui-brand-subtle)}
.layout {flex:1; min-inline-size:0; position:relative; display:grid; grid-template-columns:minmax(0,1fr); gap:var(--space); margin:var(--space)}
.studio-preview-row,.guides {display:grid; grid-template-columns:repeat(12,minmax(0,1fr)); gap:calc(var(--space) * .5)}
.guides {position:absolute; inset:0; z-index:1; pointer-events:none}
.guides i {background:color-mix(in oklab,var(--ui-brand) 8%,transparent); border-inline:1px solid color-mix(in oklab,var(--ui-brand) 25%,transparent)}
.studio-preview-row button {
  container:block / inline-size; display:flex; align-items:start; min-height:6em; padding:var(--space);
  border:1px solid var(--ui-border-subtle); background:var(--ui-bg-surface); text-align:start
}
:is(.studio-preview-row,.overlays) button[aria-pressed=true] {outline:.15em solid var(--ui-brand); outline-offset:-.15em; background:var(--ui-brand-subtle)}
.studio-preview-row button:focus-visible {outline:.15em solid var(--ui-border-strong); outline-offset:1px}
@media (forced-colors:active) {
  .guides i {border:1px solid ButtonText}
  .studio-preview-row button[aria-pressed=true] {outline-color:Highlight}
}
</style>
