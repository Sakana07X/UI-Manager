<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { UiButton, UiCard, UiToolbar } from '@ui-manager/components'
import { useStudioLanguage } from './language'
import type { Draft, Library, Page, Row } from './model'
const { lang,t } = useStudioLanguage()
const props = defineProps<{
  readOnly?:boolean; draft:Draft; page:Page; library:Library; colors:Record<string,string>; canvasTheme:'dark'|'light'
}>()
const frame = ref<HTMLElement>()
const preset = ref(0)
const available = ref(0)
const width = computed(()=>preset.value || available.value)
const observer = new ResizeObserver(([entry])=>{
  if (entry) available.value = entry.contentRect.width
})
onMounted(()=>observer.observe(frame.value!))
onUnmounted(()=>observer.disconnect())
const origin = ref(0)
const destination = ref(Math.max(0,props.draft.pages.findIndex(p => p.id === props.page.id)))
const showing = computed(() => props.draft.pages[destination.value] ?? props.page)
const css = computed(() => ({
  '--studio-width':preset.value ? preset.value + 'px' : '100%',
  '--studio-gap':({compact:'.5rem',comfortable:'1rem',spacious:'1.25rem'} as Record<string,string>)[props.draft.density],
  '--studio-body':({'tool-compact':'14px','app-balanced':'15px','editorial-spacious':'16px'} as Record<string,string>)[props.draft.typography],
  ...props.colors,
}))
function navigate(delta:number) {
  if (!frame.value) return
  if (delta>0) origin.value = frame.value.scrollTop
  destination.value += delta
  frame.value.scrollTop = delta>0 ? 0 : origin.value
}
function tracks(row:Row) {
  if (width.value>=1024 && row.columns) return row.columns.join(' ')
}
function span(row:Row,i:number) {
  if (tracks(row)) return 'auto'
  if (width.value>=1024) return 'span '+row.blocks[i]!.span
  const pattern = width.value<640 ? row.mobileGrid ?? '12' :
    row.tabletGrid ?? (['4+4+4','3+6+3','6+6'].includes(row.grid) ? '6+6' : '12')
  const parts = pattern.split('+').map(Number)
  const column = i % parts.length
  const remaining = 12 - parts.slice(0,column).reduce((sum,n)=>sum+n,0)
  return 'span '+(i===row.blocks.length-1 ? remaining : parts[column])
}
</script>

<template>
  <UiCard class="studio-panel">
    <div class="studio-line">
      <h2>{{ t('页面结构','Page structure') }}</h2>
      <select v-model="preset" :aria-label="t('视口宽度','Viewport width')">
        <option :value="0">{{ t('适应宽度','Fit width') }}</option>
        <option v-for="size in [375,768,1280]" :key="size" :value="size">{{ size }} px</option>
      </select>
    </div>
    <div ref="frame" class="studio-frame" :data-canvas-theme="canvasTheme" :style="[css,{colorScheme:canvasTheme}]" tabindex="0" role="region" :aria-label="t('页面结构预览','Layout preview')">
      <div class="studio-canvas">
        <header>{{ showing.title }} · {{ t('结构预览','Structure preview') }} · {{ canvasTheme==='dark' ? t('深色画布','Dark canvas') : t('浅色画布','Light canvas') }}</header>
        <div>
          <div v-for="row in Object.values(showing.regions).flat()" :key="row.blocks[0]!.id" class="studio-preview-row" :style="{gridTemplateColumns:tracks(row)}">
            <div v-for="(block,i) in row.blocks" :key="block.id" :style="{gridColumn:span(row,i)}">
              <strong>{{ block.id }}</strong>
              <code v-if="block.icon">{{ block.icon }}</code>
              <span>{{ library.components.find(c => c.id === block.component)?.title[lang] || t('命名槽','Named slot') }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
    <UiToolbar :label="t('预览导航','Preview navigation')">
      <UiButton variant="secondary" :disabled="destination===0" @click="navigate(-1)">{{ t('返回','Back') }}</UiButton>
      <UiButton variant="secondary" :disabled="destination>=draft.pages.length-1" @click="navigate(1)">{{ t('前进','Next') }}</UiButton>
      <output>{{ showing.title }} · {{ destination+1 }} / {{ draft.pages.length }}</output>
    </UiToolbar>
  </UiCard>
</template>

<style scoped>
.studio-frame { max-inline-size:100%; scrollbar-width:thin; max-block-size:22rem; overflow:auto; background:var(--ui-bg-canvas); border:1px solid var(--ui-border-subtle); border-radius:.65rem }
.studio-canvas { inline-size:var(--studio-width); padding:var(--studio-gap); color:var(--ui-text-primary); font-size:var(--studio-body) }
.studio-canvas header { font-size:var(--ui-caption); color:var(--ui-text-secondary) }
.studio-preview-row { display:grid; grid-template-columns:repeat(12,minmax(0,1fr)); gap:var(--studio-gap); margin-block-start:var(--studio-gap) }
.studio-preview-row > div { display:flex; gap:.4rem; align-items:center; justify-content:space-between; flex-wrap:wrap; padding:.5rem .75rem; border:1px solid var(--ui-border-subtle); background:var(--ui-bg-surface); border-radius:.55rem }
.studio-preview-row span { display:block; color:var(--ui-text-secondary); font-size:.9em }
:root[data-theme="light"] .studio-frame[data-canvas-theme="dark"],
:root[data-theme="dark"] .studio-frame[data-canvas-theme="light"] { --ui-text-primary:CanvasText; --ui-text-secondary:CanvasText; --ui-bg-canvas:Canvas; --ui-bg-surface:Canvas; --ui-border-subtle:ButtonBorder }
</style>
