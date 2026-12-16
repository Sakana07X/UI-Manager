<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { UiCard } from '@ui-manager/components'
import { useStudioLanguage } from './language'
import { slots, type DocumentState, type Draft, type Page, type Row } from './model'
import CanvasWireframe from './CanvasWireframe.vue'

const { lang,t } = useStudioLanguage()
const props = defineProps<{
  planning:boolean; imported:boolean; view?:string
  draft:Draft; page:Page; project:DocumentState; colors:Record<string,string>; canvasTheme:'dark'|'light'; active:string
}>()
const emit=defineEmits<{edit:[id:string]; navigate:[id:string]}>()
const frame=ref<HTMLElement>()
const preset=ref(0)
const shell=ref(true)
const guides=ref(false)
const available=ref(0)
const width=computed(()=>preset.value || available.value)
const source=computed(()=>new Map(Object.entries(props.project.slotSummaries?.[props.page.id]?.slots ?? {})))
const index=computed(()=>props.draft.pages.indexOf(props.page))
const navigation=computed(()=>{
  const start=Math.max(0,index.value-2)
  return props.draft.pages.slice(start,start+5)
})
const overlays=computed(()=>props.page.overlays.map(({id})=>({
  id, triggers:slots(props.page).filter(b=>b.interactions?.some(a=>a.target==='overlay:'+id)),
})))
const sizes=computed(()=>[
  [0,t('适应','Fit')],[1280,t('桌面','Desktop')],[768,t('平板','Tablet')],[375,t('手机','Phone')],
] as const)
const observer=new ResizeObserver(([entry])=>{
  if (entry) available.value=entry.contentRect.width
})
onMounted(()=>observer.observe(frame.value!))
onUnmounted(()=>observer.disconnect())
watch(()=>props.page.id,()=>frame.value?.scrollTo(0,0))
watch(()=>props.active,id=>{
  const view=frame.value
  const block=Array.from(view?.querySelectorAll<HTMLElement>('[data-canvas-block]') ?? []).find(el=>el.dataset.canvasBlock===id)
  if (!view || !block) return
  const rect=block.getBoundingClientRect(), bounds=view.getBoundingClientRect()
  if (rect.top<bounds.top || rect.bottom>bounds.bottom) view.scrollTop+=rect.top-bounds.top-6
},{flush:'post'})
const css=computed(()=>({
  '--canvas-width':preset.value ? preset.value+'px' : '100%',
  '--scale':preset.value && available.value ? Math.min(1,available.value/preset.value) : 1,
  '--ui-gap':({compact:'.75rem',comfortable:'1rem',spacious:'1.25rem'} as Record<string,string>)[props.draft.density],
  '--ui-body':({'tool-compact':'.875rem','app-balanced':'1rem','editorial-spacious':'1.125rem'} as Record<string,string>)[props.draft.typography],
  colorScheme:props.canvasTheme,
  ...props.colors,
}))
function tracks(row:Row) {
  if (width.value>=1024 && row.columns) return row.columns.join(' ')
}
function span(row:Row,i:number) {
  if (width.value>=1024) return row.blocks[i]!.span
  const pattern = width.value<640 ? row.mobileGrid ?? '12' :
    row.tabletGrid ?? (['4+4+4','3+6+3','6+6'].includes(row.grid) ? '6+6' : '12')
  const parts = pattern.split('+').map(Number)
  const column = i % parts.length
  const remaining = 12 - parts.slice(0,column).reduce((sum,n)=>sum+n,0)
  return i===row.blocks.length-1 ? remaining : parts[column]
}
</script>

<template>
  <UiCard class="studio-panel">
    <div class="studio-line options-line">
      <h2>{{ t('结构蓝图','Blueprint') }}</h2>
      <button type="button" data-toggle-shell :aria-pressed="shell" @click="shell=!shell">{{t('应用外壳','App shell')}}</button>
      <button type="button" data-toggle-grid :aria-pressed="guides" @click="guides=!guides">{{t('12 列参考线','12-column grid')}}</button>
    </div>
    <div class="sizes" role="group" :aria-label="t('视口宽度','Viewport width')">
      <button v-for="[size,label] in sizes" :key="size" type="button" :data-viewport="size"
        :aria-pressed="preset===size" @click="preset=size">{{label}} <span v-if="size">{{size}}</span></button>
    </div>
    <div ref="frame" class="studio-frame" :data-canvas-theme="canvasTheme" :style="css"
      tabindex="0" role="region" :aria-label="t('页面结构预览','Layout preview')">
      <div class="studio-canvas" :data-viewport-width="Math.round(width)">
        <header v-if="shell" data-app-shell>
          <span v-if="width<640" data-hamburger aria-hidden="true">☰</span>
          <span v-else>{{project.projectName}}</span>{{page.title}}
        </header>
        <div class="body">
          <nav v-if="shell && width>=640" class="nav" aria-labelledby="nearby-pages">
            <span id="nearby-pages">{{t('相邻页示意','Nearby pages preview')}}</span>
            <button v-for="item in navigation" :key="item.id" type="button" :aria-current="item.id===page.id?'page':undefined"
              :title="item.title" @click="emit('navigate',item.id)">{{item.title}}</button>
          </nav>
          <div class="layout">
            <div v-if="guides" class="guides" data-grid-guides aria-hidden="true"><i v-for="n in 12" :key="n"/></div>
            <div v-for="row in Object.values(page.regions).flat()" :key="row.blocks[0]!.id"
              class="studio-preview-row" :style="{gridTemplateColumns:tracks(row)}">
              <button v-for="(block,i) in row.blocks" :key="block.id" type="button" :data-canvas-block="block.id"
                :style="{gridColumn:tracks(row)?'auto':'span '+span(row,i)}" :aria-pressed="active===block.id" @click="emit('edit',block.id)">
                <CanvasWireframe :block="block" :summary="source.get(block.id)"
                  :size="(tracks(row) && row.columns?.[i]?.replace('minmax(0,1fr)','1fr')) || span(row,i)+'/12'" :planning="planning" :imported="imported" :view="view"
                  :title="project.library.components.find(c=>c.id===block.component)?.title[lang]"/>
              </button>
            </div>
          </div>
        </div>
        <div v-if="overlays.length" class="studio-line overlays">
          <span v-for="o in overlays" :key="o.id" :class="{linked:o.triggers.some(b=>b.id===active)}">
            {{t('浮层','Overlay')}} · {{o.id}}
            <code v-for="name in source.get(o.id)?.components" :key="name"> &lt;{{name}} /&gt;</code>
            <button v-for="b in o.triggers" :key="b.id" type="button" @click="emit('edit',b.id)">← #{{b.id}}</button>
          </span>
        </div>
      </div>
    </div>
    <code v-if="view && !imported" class="view">{{view}}</code>
    <div class="studio-line pager">
      <button type="button" :disabled="index<=0" :aria-label="t('上一页','Previous page')" @click="emit('navigate',draft.pages[index-1]!.id)">←</button>
      <output>{{page.title}} · {{index+1}} / {{draft.pages.length}}</output>
      <button type="button" :disabled="index>=draft.pages.length-1" :aria-label="t('下一页','Next page')" @click="emit('navigate',draft.pages[index+1]!.id)">→</button>
    </div>
  </UiCard>
</template>

<style scoped>
.options-line button,.sizes button,.pager {font-size:var(--small)}
.options-line button,.sizes button {padding:.3rem .45rem}
.sizes {display:grid; grid-template-columns:minmax(0,.7fr) repeat(3,minmax(0,1fr)); padding:.2rem; background:var(--ui-bg-subtle); border-radius:var(--ui-control-radius)}
.sizes button {background:transparent; border-color:transparent; line-height:1.25}
.sizes span {display:inline-block; font-variant-numeric:tabular-nums}
:is(.sizes,.options-line) button[aria-pressed=true] {background:var(--ui-brand-subtle); color:var(--ui-brand); border-color:currentColor; font-weight:600}
.pager {justify-content:center}
.pager output {text-align:center; flex:1}
.studio-frame {
  container-type:inline-size; max-block-size:27rem; overflow:auto; scrollbar-width:thin; background:var(--ui-bg-canvas);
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
  zoom:var(--scale); inline-size:var(--canvas-width); margin-inline:auto; color:var(--ui-text-primary);
  font-size:calc(var(--ui-body) / var(--scale)); --space:calc(var(--ui-gap) * .55 / var(--scale))
}
header,.nav {background:var(--ui-bg-surface); padding:var(--space)}
header {display:flex; align-items:center; gap:.65em; border-bottom:1px solid var(--ui-border-subtle); font-weight:600}
header span {color:var(--ui-text-secondary); font-size:.9em}
.body {display:flex}
.nav {display:grid; grid-template-columns:minmax(0,1fr); align-content:start; gap:.45em; inline-size:23%; border-inline-end:1px solid var(--ui-border-subtle)}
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
  display:flex; align-items:start; padding:var(--space);
  border:1px solid var(--ui-border-subtle); background:var(--ui-bg-surface); text-align:start
}
.studio-preview-row button[aria-pressed=true] {outline:.15em solid var(--ui-brand); outline-offset:-.15em; background:var(--ui-brand-subtle)}
.studio-preview-row button:focus-visible {outline:.15em solid var(--ui-border-strong); outline-offset:1px}
@container (max-width:22rem) {
  [data-viewport-width="1280"] {--space:.35em}
  [data-viewport-width="1280"] .studio-preview-row button {font-size:.88em; padding:.18em}
}
@media (forced-colors:active) {
  .guides i {border:1px solid ButtonText}
  .studio-preview-row button[aria-pressed=true] {outline-color:Highlight}
}
</style>
