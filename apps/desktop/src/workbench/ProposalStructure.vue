<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { lang, t } from '../preferences'
import { sources } from '../components/references'
import type { Row } from './model'
import type { Proposal, LayoutVariant } from './proposal'

const props=defineProps<{variant:LayoutVariant;baseRows:Row[];fresh:boolean;result:Proposal}>()
const useLayout=defineModel<boolean>({required:true})
// Display translations for generated role IDs, not new source entries.
// Preserve actual slot names for existing pages and in the review.
const roleNames:Record<string,string>={
  'conversion-optimized':'转化入口',cta:'行动按钮','data-dense':'密集数据总览','data-dense-dashboard':'高密度数据面板',
  demo:'演示',direct:'直接呈现',directory:'目录',documentation:'文档','documentation-landing':'文档入口',
  'drill-down':'向下钻取','enterprise-gateway':'企业门户',faq:'常见问题','feature-rich':'功能展示',
  'feature-rich-showcase':'产品功能展示',features:'功能介绍',hero:'首屏主视觉','interactive-demo':'交互演示',
  marketplace:'市场',minimal:'简洁呈现','product-demo':'产品演示','real-time':'实时状态','storytelling-driven':'叙事展示',trust:'可信凭据',
}
function slotName(key:string){
  if(!props.fresh)return key
  return lang.value==='zh'?roleNames[key]??key:key.replaceAll('-',' ')
}
// Width is a display setting. Keep the selected proposal, evidence and rows
// unchanged, even when the window moves across a project breakpoint.
const windowWidth=ref(window.innerWidth)
const requestedWidth=ref<number>()
const previewWidth=computed({
  get:()=>requestedWidth.value ?? (windowWidth.value<640 ? 375 : windowWidth.value<1024 ? 768 : 1280),
  set:(width:number)=>{requestedWidth.value=width},
})
function onResize(){windowWidth.value=window.innerWidth}
onMounted(()=>window.addEventListener('resize',onResize))
onUnmounted(()=>window.removeEventListener('resize',onResize))
const screens=computed(()=>[
  {width:1280,name:t('桌面','Desktop')},
  {width:768,name:t('平板','Tablet')},
  {width:375,name:t('手机','Phone')},
])
// Layout projections admit only full-width and paired rows with default
// breakpoints. For those rows the compiler keeps pairs at 768, stacks at 375.
function previewLines(list:Row[]){
  return list.flatMap(row=>previewWidth.value===375 ? row.blocks.map(block=>[block]) : [row.blocks])
}
const displayedRows=computed(()=>previewLines(useLayout.value?props.variant.option.rows:props.baseRows))
</script>

<template>
  <fieldset class="layout-picker" data-layout-picker>
    <legend>{{t('比较页面结构','Compare page structures')}}</legend>
    <p>{{fresh
      ? t('只规划命名槽，不生成业务组件、数据或交互。','Named slots only. This does not implement components, data or interactions.')
      : t('只移动已匹配的整行，保留区块、交互和浮层。','Only reorder matching rows. Preserve blocks, interactions and overlays.')}}</p>
    <fieldset class="width-picker">
      <legend>{{t('预览宽度，不改布局','Preview width only. No layout changes.')}}</legend>
      <div>
        <label v-for="screen in screens" :key="screen.width" :class="{chosen:previewWidth===screen.width}">
          <input type="radio" v-model="previewWidth" name="structure-width" :value="screen.width" :data-layout-width="screen.width">
          <span>{{screen.name}} <small>{{screen.width}} px</small></span>
        </label>
      </div>
    </fieldset>
    <div class="layout-grid">
      <label :class="{picked:!useLayout}">
        <span><input v-model="useLayout" type="radio" name="structure" :value="false" data-layout-base>
          {{fresh?t('按场景概括','Scenario outline'):t('保持现有布局','Keep current layout')}}</span>
        <small>{{fresh?result.layout:t('不调整当前主区。','No change to the main area.')}}</small>
        <span class="layout-map" data-layout-original>
          <span v-for="line in previewLines(baseRows)" :key="line[0]?.id">
            <span v-for="block in line" :key="block.id" :title="block.id" :style="{flex:block.span}">{{slotName(block.id)}}</span>
          </span>
        </span>
      </label>
      <label :class="{picked:useLayout}">
        <span><input v-model="useLayout" type="radio" name="structure" :value="true" data-layout-source>
          {{variant.ref.title[lang]}}</span>
        <small>{{sources.get(variant.ref.sourceId)?.name}} · {{variant.ref.id}}</small>
        <span class="layout-map" data-layout-adapted>
          <span v-for="line in previewLines(variant.option.rows)" :key="line[0]?.id">
            <span v-for="block in line" :key="block.id" :title="block.id" :style="{flex:block.span}">{{variant.labels.get(block.id)}}</span>
          </span>
        </span>
      </label>
    </div>
    <p role="status" data-layout-status>
      {{t('当前选择：','Selected: ')}}{{useLayout?variant.ref.title[lang]:fresh?t('场景概括','Scenario outline'):t('现有布局','Current layout')}} ·
      {{previewWidth}} px · {{displayedRows.length}} {{t('行','rows')}} / {{displayedRows.flat().length}} {{t('个槽位','slots')}}
    </p>
    <p><strong>{{sources.get(variant.ref.sourceId)?.name}} · {{t('来源结构适配','Structure adaptation')}}</strong>　{{variant.impact}}</p>
    <details>
      <summary>{{t('适用条件与限制','Fit and limitations')}}</summary>
      <p>{{variant.ref.when[lang]}}</p>
      <p>{{variant.ref.counterexample[lang]}}</p>
    </details>
    <small>{{t('结构示意，不是页面截图。选用来源结构时，对应依据会一并进入草稿。','Structure diagrams, not screenshots. Choosing the source structure includes its citation in the draft.')}}</small>
  </fieldset>
</template>

<style scoped>
.layout-picker { border:0; padding:0; min-inline-size:0; margin:.85rem 0 }
.layout-picker legend { font-weight:650; padding:0 }
.layout-picker p { margin-block:.4rem }
.width-picker { border:0; padding:0; margin:.75rem 0; min-inline-size:0 }
.width-picker legend { font-size:.82rem; margin-block-end:.3rem }
.width-picker>div { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.25rem; max-inline-size:27rem }
.width-picker label { display:flex; justify-content:center; align-items:center; position:relative; min-block-size:2.5rem; border:1px solid var(--rule); border-radius:var(--ui-control-radius); background:var(--ui-bg-canvas); cursor:pointer; text-align:center; padding:.3rem }
.width-picker label small { display:inline-block; white-space:nowrap }
.width-picker label.chosen { background:var(--ui-brand); color:var(--ui-text-inverse); border-color:var(--ui-brand); font-weight:600 }
.width-picker label.chosen small { color:inherit }
.width-picker input { position:absolute; margin:0; padding:0; opacity:0; inset:0; inline-size:100%; block-size:100%; cursor:pointer }
.width-picker label:focus-within { outline:2px solid var(--ui-brand); outline-offset:2px }
@media (forced-colors:active) {
  .width-picker label.chosen { outline:2px solid Highlight; outline-offset:-4px }
  .width-picker label:focus-within { border:2px dashed ButtonText }
}
.layout-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr)); gap:.75rem; margin:.65rem 0 }
.layout-grid label { align-content:start; padding:.8rem; background:var(--ui-bg-canvas); border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); cursor:pointer }
.layout-grid .picked { border-color:var(--ui-brand); box-shadow:inset 0 0 0 1px var(--ui-brand) }
.layout-grid input { inline-size:1rem; block-size:1rem; min-block-size:0; margin:0 .25rem 0 0; padding:0; accent-color:var(--ui-brand); vertical-align:middle }
.layout-grid label>span:first-child { font-weight:600 }
.layout-grid label:focus-within { outline:2px solid var(--ui-brand); outline-offset:2px }
.layout-grid label:hover { border-color:var(--ui-brand) }
.layout-map { display:grid; gap:.3rem; margin-block-start:.4rem }
.layout-map>span { display:flex; gap:.3rem }
.layout-map>span>span { text-align:center; background:var(--ui-bg-subtle); color:var(--ui-text-primary); border-radius:.3rem; padding:.35rem; min-inline-size:0; font-size:.78rem }
.layout-grid label {display:grid; gap:.25rem; min-inline-size:0}
</style>
