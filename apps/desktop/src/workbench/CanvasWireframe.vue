<script setup lang="ts">
import { computed } from 'vue'
import { UiIcon as SpriteIcon } from '@ui-manager/components'
import sprite from '../assets/public-icons.svg?no-inline'
import { useStudioLanguage } from './language'
import type { Block, Interaction, SlotSummary } from './model'

const props=defineProps<{
  block:Block; title?:string; size:string; summary?:SlotSummary; planning:boolean; imported:boolean; view?:string
}>()
const {t}=useStudioLanguage()
const heading=computed(()=>props.title || props.summary?.headings[0])
const headings=computed(()=>props.summary?.headings.filter(text=>text!==heading.value))
const controls:Record<string,string>={
  table:'表格',form:'表单',input:'输入框',select:'选择框',textarea:'多行输入框',button:'按钮',
  dialog:'对话框',nav:'导航',details:'折叠区',ul:'无序列表',ol:'有序列表',
}
function actionLabel({trigger,target}:Interaction) {
  if(!target.includes(':'))return target
  const [kind,id]=target.split(':')
  const action=trigger==='click'?t('点击','Click'):trigger
  return action+' → '+(kind==='overlay'?t('浮层','Overlay'):t('路由','Route'))+' '+id
}
</script>

<template>
  <span class="blueprint">
    <span class="heading">
      <SpriteIcon v-if="block.icon" :name="block.icon" :sprite="sprite" size="1.2em"/>
      <strong v-if="heading">{{heading}}</strong>
      <code :class="{primary:!heading}">#{{block.id}}</code>
      <span class="size">{{size}}</span>
    </span>
    <code v-if="block.icon">{{block.icon}}</code>
    <template v-if="imported">
      <code v-if="view">{{view}}</code>
      <span>{{t('整体业务视图插槽 · 仅静态分析，不运行项目代码','Whole view slot · Static analysis only. Project code is never run.')}}</span>
    </template>
    <span v-if="planning">{{t('规划命名槽 · 待业务视图绑定','Planned slot · Awaiting view binding')}} #{{block.id}}</span>
    <span v-else-if="!summary">{{t('暂无源码摘要','Source summary unavailable')}}</span>
    <span v-else-if="!heading && !summary.components.length && !summary.controls.length">
      {{t('未识别到静态标题、组件或控件','No static headings, components or controls found')}}
    </span>
    <span v-for="text in headings" :key="text">{{text}}</span>
    <span v-if="summary?.components.length || summary?.controls.length" class="tags">
      <code v-for="item in summary?.components" :key="item">&lt;{{item}} /&gt;</code>
      <span v-for="tag in summary?.controls" :key="tag">{{t(controls[tag] ?? tag,tag)}}</span>
    </span>
    <span v-else-if="block.component && !title">{{block.component}}</span>
    <span v-for="(action,i) in block.interactions" :key="action.target+'-'+i" class="action">{{actionLabel(action)}}</span>
  </span>
</template>

<style scoped>
.blueprint {display:grid; grid-template-columns:minmax(0,1fr); gap:.35em; inline-size:100%; color:var(--ui-text-secondary); font-size:.9em}
.heading,.tags {display:flex; align-items:center; flex-wrap:wrap; gap:.35em .55em}
strong,.primary {font-size:1.1em; font-weight:650; color:var(--ui-text-primary)}
.size {margin-inline-start:auto; font-variant-numeric:tabular-nums}
.tags > *, .size {min-inline-size:0; border-radius:.35em; padding:.12em .35em; background:var(--ui-bg-subtle)}
.tags code,.action {color:var(--ui-brand)}
.action {font-weight:600}
@media (forced-colors:active) {
  .tags > *, .size {border:1px solid ButtonText}
}
</style>
