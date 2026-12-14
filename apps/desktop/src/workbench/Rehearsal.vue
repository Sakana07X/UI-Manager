<script setup lang="ts">
import { computed, ref } from 'vue'
import { useStudioLanguage } from './language'
import type { Draft, Library, Page, Row } from './model'
const { lang,t } = useStudioLanguage()
const props = defineProps<{
  readOnly?:boolean; draft:Draft; page:Page; library:Library; colors:Record<string,string>; canvasTheme:'dark'|'light'
}>()
const frame = ref<HTMLElement>()
const width = ref(768)
const origin = ref(0)
const destination = ref(Math.max(0,props.draft.pages.findIndex(p => p.id === props.page.id)))
const showing = computed(() => props.draft.pages[destination.value] ?? props.page)
const css = computed(() => ({
  '--studio-width':width.value + 'px',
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
function span(row:Row,i:number) {
  if (width.value>=1024) return row.blocks[i]!.span
  const pattern = width.value<640 ? row.mobileGrid ?? '12' :
    row.tabletGrid ?? (['4+4+4','6+6'].includes(row.grid) ? '6+6' : '12')
  const parts = pattern.split('+')
  if (i % parts.length === 0 && i === row.blocks.length-1) return 12
  return Number(parts[i % parts.length])
}
</script>

<template>
  <section class="studio-panel">
    <div class="studio-line">
      <h2>{{ t('页面结构','Page structure') }}</h2>
      <select v-model="width" :aria-label="t('视口宽度','Viewport width')">
        <option v-for="size in [375,768,1280]" :key="size" :value="size">{{ size }} px</option>
      </select>
    </div>
    <div ref="frame" class="studio-frame" :data-canvas-theme="canvasTheme" :style="[css,{colorScheme:canvasTheme}]" tabindex="0" role="region" :aria-label="t('页面结构预览','Layout preview')">
      <div class="studio-canvas">
        <header>{{ draft.pages.length }} {{ t('页 · 结构预览','pages · Structure preview') }} · {{ canvasTheme==='dark' ? t('深色画布','Dark canvas') : t('浅色画布','Light canvas') }}</header>
        <div>
          <h3>{{ showing.title }}</h3>
          <div v-for="row in Object.values(showing.regions).flat()" :key="row.blocks[0]!.id" class="studio-preview-row">
            <div v-for="(block,i) in row.blocks" :key="block.id" :style="{gridColumn:'span '+span(row,i)}">
              <strong>{{ block.id }}</strong>
              <code v-if="block.icon">{{ block.icon }}</code>
              <span>{{ library.components.find(c => c.id === block.component)?.title[lang] || t('命名槽','Named slot') }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="studio-line">
      <button type="button" :disabled="destination===0" @click="navigate(-1)">{{ t('返回','Back') }}</button>
      <button type="button" :disabled="destination>=draft.pages.length-1" @click="navigate(1)">{{ t('前进','Next') }}</button>
      <output>{{ showing.title }} · {{ destination+1 }} / {{ draft.pages.length }}</output>
    </div>
  </section>
</template>

<style scoped>
.studio-frame { max-inline-size:100%; max-block-size:22rem; overflow:auto; background:var(--ui-bg-canvas); border:1px solid var(--ui-border-subtle); border-radius:.65rem }
.studio-canvas { inline-size:var(--studio-width); padding:var(--studio-gap); color:var(--ui-text-primary); font-size:var(--studio-body) }
.studio-canvas header { font-size:.8em; color:var(--ui-text-secondary) }
.studio-preview-row { display:grid; grid-template-columns:repeat(12,minmax(0,1fr)); gap:var(--studio-gap); margin-block-start:var(--studio-gap) }
.studio-preview-row > div { padding:var(--studio-gap); border:1px solid var(--ui-border-subtle); background:var(--ui-bg-surface); border-radius:.55rem }
.studio-preview-row span { display:block; color:var(--ui-text-secondary); font-size:.9em }
.studio-frame { --ui-text-primary:CanvasText; --ui-text-secondary:CanvasText; --ui-bg-canvas:Canvas; --ui-bg-surface:Canvas; --ui-border-subtle:ButtonBorder }
</style>
