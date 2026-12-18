<script setup lang="ts">
import {computed, nextTick, ref, watch} from 'vue'
import {UiCard} from '@ui-manager/components'
import {context, contextFailed, project as workspace, selectedPage, writing} from '../host'
import {dark, expert, t} from '../preferences'
import {useSharedPreview} from '../review/useSharedPreview'
import type {ReviewNotes} from '../review/useReviewNotes'
import ProjectPreview from '../components/ProjectPreview.vue'
import {slots, type DocumentState, type Draft, type Page} from './model'
import Rehearsal from './Rehearsal.vue'

const props=defineProps<{
  project?:DocumentState; draft?:Draft; page:Page; colors?:Record<string,string>; canvasTheme?:'light'|'dark'
  notes?:ReviewNotes; active?:string
}>()
const emit=defineEmits<{select:[id:string]; proposal:[]; navigate:[id:string]; annotate:[id:string]}>()

const planning=computed(()=>!props.notes && !props.project?.draft.pages.some(item=>item.id===props.page.id))
const imported=computed(()=>selectedPage.value?.id===props.page.id && selectedPage.value.imported)
const singleImport=computed(()=>!!imported.value && slots(props.page).length===1)
const {live,viewport,link}=useSharedPreview()
const eligible=computed(()=>!planning.value && !props.project?.readOnly && !workspace.value?.readOnly &&
  selectedPage.value?.id===props.page.id && !imported.value)
const targets=computed(()=>props.notes?.targets.slots ?? slots(props.page).map(block=>block.id))
const devices=computed(()=>[
  ['desktop',1280,t('桌面','Desktop')],['tablet',768,t('平板','Tablet')],['phone',375,t('手机','Phone')],
] as const)
const width=computed(()=>devices.value.find(([id])=>id===viewport.value)?.[1] ?? 1280)
const panel=ref<HTMLElement>()
const blueprint=ref<InstanceType<typeof Rehearsal>>()
watch([()=>props.page.id,live],([,showLive],[,wasLive])=>{
  const column=panel.value?.closest('.ui-block')
  if(column)column.scrollTop=0
  if(wasLive && !showLive)void nextTick(()=>blueprint.value?.reveal(props.notes?.targets.target ?? props.active ?? ''))
},{flush:'post'})
const shell=ref(false)
const guides=ref(false)
function select(id:string) {
  if(props.notes)return emit('annotate',id)
  emit('select',id)
}
function selectOutline(id:string) {
  select(id)
  blueprint.value?.reveal(id)
}
function recipes() {
  const heading=panel.value?.closest('.studio')?.querySelector<HTMLElement>('[data-plan-pages]')
  heading?.focus({preventScroll:true})
  heading?.scrollIntoView({block:'center'})
}
defineExpose({select:selectOutline})
</script>

<template>
  <UiCard class="studio-panel stage-panel">
    <div ref="panel" class="segments" role="group" :aria-label="t('主舞台','Stage')">
      <button type="button" class="structure" data-review-structure data-stage="blueprint" :aria-pressed="!live || !eligible"
        :aria-describedby="imported?'imported-note':undefined" @click="live=false">{{t('结构蓝图','Structure blueprint')}}</button>
      <button type="button" data-stage="live" :aria-pressed="live && eligible" :disabled="!eligible"
        @click="live=true">{{t('本机实景','Live preview')}}</button>
    </div>
    <p v-if="!live || !eligible" class="stage-hint">
      {{notes ? t('结构蓝图展示静态布局，不运行应用代码。','The blueprint shows the layout without running app code.')
        : t('结构蓝图可编排网格与区块，不运行应用代码。','Arrange grids and blocks without running app code.')}}
      <button v-if="eligible" type="button" @click="live=true">{{t('切换到本机实景，连接运行中的页面 →','Open live preview to connect a running page →')}}</button>
    </p>
    <div class="studio-line options-line">
      <div class="segments" role="group" :aria-label="t('视口宽度','Viewport width')">
        <button v-for="[id,size,label] in devices" :key="id" type="button" :data-viewport="size"
          :aria-pressed="viewport===id" @click="viewport=id">{{label}} {{size}}</button>
      </div>
      <template v-if="!live || !eligible">
        <button type="button" data-toggle-shell :aria-pressed="shell" @click="shell=!shell">{{t('应用外壳','App shell')}}</button>
        <button type="button" data-toggle-grid :aria-pressed="guides" @click="guides=!guides">{{t('12 列参考线','12-column grid')}}</button>
      </template>
    </div>
    <p v-if="imported" id="imported-note" data-preview-imported class="studio-note">
      <strong>{{t('导入页仅支持结构蓝图。','Imported pages support the structure blueprint only.')}}</strong>
      {{t('完成源码绑定并构建后，可在受管页连接本机实景预览。','After binding the source and building, you can connect a local preview on managed pages.')}}
      {{t('查看运行效果，请在你已启动且信任的 Vue 或 Nuxt 应用中打开实际路由，不要使用简报推断的路径。','To check the result, open the actual route in your trusted running Vue or Nuxt app, not the path inferred in the brief.')}}
    </p>
    <div v-if="!notes && singleImport" class="studio-line" data-single-import>
      <RouterLink to="/review">{{t('页面批注','Review page')}}</RouterLink>
      <button type="button" @click="emit('proposal')">{{t('设计方案','Design proposal')}}</button>
      <button type="button" @click="recipes">{{t('配方与规划新页','Recipes & new pages')}}</button>
    </div>
    <p v-if="workspace?.readOnly" role="status">{{t('项目只读，蓝图仅列出已有批注涉及的区块，可查看批注与核销记录。','Read-only project. The blueprint shows sections from existing notes and resolution history.')}}</p>
    <p v-else-if="planning">{{t('草稿页仅支持结构蓝图。','Only the blueprint is available for a draft page.')}}</p>
    <template v-if="notes && !workspace?.readOnly">
      <p v-if="contextFailed" role="alert">{{t('读取失败，请刷新页面。','Could not read the page. Refresh to try again.')}}</p>
      <p v-else-if="!context" role="status">{{t('正在读取页面结构…','Reading page structure…')}}</p>
      <p v-else-if="!context.complete">{{t('仅展示上下文返回的部分区块。','Showing a partial page from the current context.')}}</p>
      <p v-else-if="!targets.length">{{t('当前页面没有可定位的区块，可改为整页批注。','No addressable sections. Add a page note instead.')}}</p>
      <p v-else-if="!project">{{t('缺少列宽的区块按顺序单列展示。','Sections without widths appear in a single column.')}}</p>
    </template>
    <ProjectPreview v-if="eligible && (live || link)" v-show="live" :compact="!notes" :viewport="viewport" :slots="targets"
      :editing="writing || !!notes?.targets.message || !!notes?.queue.busy" @select="select"/>
    <Rehearsal ref="blueprint" v-if="!live || !eligible" :page="page" :draft="draft" :project="project" :colors="colors" :canvas-theme="canvasTheme ?? (dark?'dark':'light')"
      :planning="planning" :imported="singleImport"
      :active="notes ? notes.targets.target ?? '' : active ?? ''" :notes="notes" :width="width" :shell="shell" :guides="guides"
      @edit="select" @navigate="emit('navigate',$event)"/>
    <code v-if="notes && expert && context">{{context.view}} · {{context.rev}}</code>
  </UiCard>
</template>

<style scoped>
.segments {display:flex;flex-wrap:wrap;gap:.2rem;padding:.2rem;background:var(--wash);border-radius:var(--ui-control-radius)}
.segments button {flex:auto;background:transparent;border-color:transparent;font-size:.9rem;font-weight:600}
.stage-hint {font-size:var(--small);color:var(--ui-text-secondary);margin:0}
.stage-hint button {color:var(--ui-brand);background:none;border:0;padding:0;text-decoration:underline;text-underline-offset:.2em}
.options-line {gap:.35rem}
.options-line button {font-size:var(--small);padding:.25rem .45rem;font-variant-numeric:tabular-nums}
.options-line .segments {margin-inline-end:auto}
.stage-panel button[aria-pressed=true] {background:var(--ui-brand-subtle);color:var(--ui-brand);border-color:currentColor}
</style>
