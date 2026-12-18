<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { UiButton, UiCard, UiRadioGroup, UiToolbar } from '@ui-manager/components'
import { lang, expert, t } from '../preferences'
import type { DocumentState, Draft, Page } from './model'
import type { Swatch } from './useStudioTheme'
import LayoutEditor from './LayoutEditor.vue'

const props=defineProps<{
  project:DocumentState;draft:Draft;page:Page;busy:boolean;validSeeds:boolean;swatches:Swatch[]
}>()
const emit=defineEmits<{save:[];exportTokens:[];status:[text:string]}>()
const active=defineModel<string>('active',{required:true})
const localName=defineModel<string>('name',{required:true})
const theme=defineModel<'host'|'light'|'dark'>('theme',{required:true})
const seeds=defineModel<string>('seeds',{required:true})

const panel=ref<'block'|'theme'|'proposal'>('block')
const summary=computed(()=>props.project.slotSummaries?.[props.page.id]?.slots[active.value])
const root=ref<HTMLElement>()
const tabs=computed(()=>({block:t('区块','Block'),theme:t('主题','Theme'),proposal:t('方案','Proposal')}))
function reveal(selector:string) {
  const target=root.value?.querySelector<HTMLElement>(selector)
  target?.focus({preventScroll:true})
  root.value?.scrollIntoView({block:'start',behavior:'instant'})
}
function select(id:string) {
  active.value=id
  panel.value='block'
  void nextTick(()=>reveal('[data-inspected-block]'))
}
function propose(fresh:boolean) {
  panel.value='proposal'
  const selector=fresh?'[data-design-new]':'[data-design-current]'
  root.value?.querySelector<HTMLButtonElement>(selector)?.click()
  void nextTick(()=>reveal(selector))
}
defineExpose({select,propose,openTheme:()=>{panel.value='theme'}})
const palettes=computed(()=>props.project.library.palettes.filter(p=>p.id!=='runtime-neutral')
  .map(p=>({value:p.id,label:p.title[lang.value]})))
const packs=computed(()=>new Map([
  ['tabler',t('Tabler · 线性','Tabler · Linear')],['lucide',t('Lucide · 极简','Lucide · Minimal')],
  ['phosphor',t('Phosphor · 柔和','Phosphor · Soft')],['heroicons',t('Heroicons · 通用','Heroicons · General')],
]))
const icons=computed(()=>props.project.library.icons.map(icon=>({
  value:icon.id,label:packs.value.get(icon.id==='ph'?'phosphor':icon.id) ?? icon.title[lang.value],
})))
const choices=(labels:Record<string,string>)=>Object.entries(labels).map(([value,label])=>({value,label}))
</script>

<template>
  <div ref="root" class="inspector">
    <UiToolbar :label="t('检查器','Inspector')" class="switcher">
      <button v-for="(title,key) in tabs" :key="'inspector-'+key" type="button" :data-inspector="key"
        :aria-pressed="panel===key" @click="panel=key">{{title}}</button>
    </UiToolbar>
    <LayoutEditor v-show="panel==='block'" v-model:active="active" :page="page" :project="project" :draft="draft"
      :busy="busy" @select="select" @status="emit('status',$event)"/>
    <Teleport v-if="expert && summary" :key="active" defer to=".inspector [data-developer]">
      <div class="source-details">
        <p v-if="summary.components.length">{{t('组件','Components')}} <code v-for="item in summary.components" :key="item">&lt;{{item}} /&gt;</code></p>
        <p v-if="summary.controls.length">{{t('控件','Controls')}} <code>{{summary.controls.join(' · ')}}</code></p>
        <p v-if="summary.headings.length">{{t('标题','Headings')}} {{summary.headings.join(' · ')}}</p>
      </div>
    </Teleport>
    <div v-show="panel==='proposal'"><slot name="proposal"/></div>
    <UiCard v-show="panel==='theme'" class="studio-panel studio-properties">
      <h2>{{ t('全局主题','Project theme') }}</h2>
      <small>{{t('配色与排版会应用到所有页面。','Colors and type apply to all pages.')}}</small>
      <UiRadioGroup v-model="theme" data-canvas-mode :label="t('画布外观 · 仅预览','Canvas · preview only')"
        :options="choices({host:t('跟随工作台','Match studio'),light:t('浅色','Light'),dark:t('深色','Dark')})"/>
      <UiRadioGroup v-model="draft.typography" :label="t('字号','Type scale')" :options="choices({
        'tool-compact':t('工具紧凑','Compact tool'),'app-balanced':t('应用均衡','Balanced app'),
        'editorial-spacious':t('阅读宽松','Spacious editorial')})"/>
      <small>{{t('工具面板适合小字号，长文阅读适合大字号。','Use smaller text for tools and larger text for reading.')}}</small>
      <UiRadioGroup v-model="draft.density" :label="t('密度','Density')" :options="choices({
        compact:t('紧凑','Compact'),comfortable:t('舒适','Comfortable'),spacious:t('宽松','Spacious')})"/>
      <small>{{t('调整内容与控件之间的留白。','Adjust spacing between controls and content.')}}</small>
      <UiRadioGroup v-model="draft.motion" :label="t('动效','Motion')" :options="choices({
        none:t('关闭','Off'),subtle:t('轻柔','Subtle'),expressive:t('灵动','Expressive')})"/>
      <small>{{t('控制交互反馈的强度。','Set the intensity of interaction feedback.')}}</small>
      <UiRadioGroup v-if="icons.length" v-model="draft.iconPack" :label="t('主图标库','Icon library')" :options="icons"/>
      <label>{{ t('描边','Stroke') }} · {{ draft.stroke }}<input v-model.number="draft.stroke" type="range" min=".5" max="4" step=".25"></label>
      <slot/>
      <details v-if="palettes.length">
        <summary>{{t('配色预设','Palette')}} · {{palettes.find(p=>p.value===draft.palette)?.label ?? t('无预设','No preset')}}</summary>
        <UiRadioGroup v-model="draft.palette" data-palette-options :label="t('配色','Palette')"
          :options="[{value:'runtime-neutral',label:t('无预设','No preset')},...palettes]"/>
      </details>
      <details v-if="swatches.length">
        <summary>{{ t('种子色与对比度','Seed colors and contrast') }}</summary>
        <label>{{ t('1–4 个十六进制色值，限预览与导出','1–4 hex colors, preview and export only') }}
          <input v-model.trim="seeds" :aria-invalid="!validSeeds" placeholder="#RRGGBB">
        </label>
        <p v-if="!validSeeds" role="alert">{{ t('用空格分隔六位色值。','Use space-separated six-digit hex colors.') }}</p>
        <p v-for="{mode,style,ratio} in swatches" :key="mode" :style="style" class="studio-swatch">
          {{mode==='light'?t('浅色','Light'):t('深色','Dark')}} · {{ page.title }} · {{ ratio.toFixed(2) }}:1 · {{ ratio>=4.5 ? 'AA' : t('需调整','Adjust') }}
        </p>
      </details>
      <UiButton variant="secondary" v-if="expert" :disabled="busy || project.readOnly || !validSeeds" @click="emit('exportTokens')">{{ t('导出 tokens.css','Export tokens.css') }}</UiButton>
      <label>{{ t('本地预设名称','Local preset name') }}<input v-model.trim="localName" maxlength="48" placeholder="layout-v2"></label>
      <UiButton variant="secondary" :disabled="busy || project.readOnly" @click="emit('save')">{{ t('另存为配方','Save as recipe') }}</UiButton>
    </UiCard>
  </div>
</template>

<style scoped>
.inspector {scroll-margin-block-start:.75rem;min-inline-size:0}
.source-details code {display:inline-block;margin-inline-end:.4rem;color:var(--ui-text-primary)}
.switcher {margin-bottom:.75rem}
.switcher button {flex:1;padding:.375rem .5rem;font-size:.875rem;font-weight:600}
.switcher [aria-pressed=true] {background:var(--ui-brand);color:var(--ui-text-inverse);border-color:transparent}
.studio-properties {font-size:.875rem;overflow-wrap:anywhere;gap:.6rem}
small {color:var(--ui-text-secondary);line-height:1.5}
</style>
