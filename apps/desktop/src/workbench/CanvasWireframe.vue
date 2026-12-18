<script setup lang="ts">
import { computed } from 'vue'
import { UiIcon as SpriteIcon } from '@ui-manager/components'
import sprite from '../assets/public-icons.svg?no-inline'
import { useStudioLanguage } from './language'
import {expert} from '../preferences'
import { blockTitle, type Block, type Interaction, type SlotSummary } from './model'

const props=defineProps<{
  block:Block; count?:number; draft?:boolean; size:string; summary?:SlotSummary; planning:boolean; imported:boolean; view?:string
}>()
const {t}=useStudioLanguage()
const heading=computed(()=>blockTitle(props.block,props.summary))
const kind=computed(()=>{
  const source=[...props.summary?.controls ?? [],...props.summary?.components ?? [],props.block.component,props.block.id].join(' ')
  if(/table|datagrid/i.test(source))return 'table'
  if(/nav|menu|tree|toolbar|header/i.test(source))return 'nav'
  if(/form|input|select|textarea|inspector/i.test(source))return 'form'
  if(/list|timeline|activity|\b[ou]l\b/i.test(source))return 'list'
  return 'cards'
})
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
      <strong>{{heading}}</strong>
      <span class="size">{{size}}</span>
      <b v-if="count" class="count" :aria-label="t(count+' 条待处理批注',count+' open notes')">{{count}}</b>
    </span>
    <span class="miniature" :data-miniature="kind" aria-hidden="true">
      <i v-for="n in (kind==='table'?9:3)" :key="n"/>
    </span>
    <span v-if="draft">{{t('草稿','Draft')}}</span>
    <span v-if="summary?.summary" class="description">{{summary.summary}}</span>
    <code v-if="expert">#{{block.id}} {{block.icon}}</code>
    <template v-if="imported">
      <code v-if="view">{{view}}</code>
      <span>{{t('整体业务视图插槽 · 仅静态分析，不运行项目代码','Whole view slot · Static analysis only. Project code is never run.')}}</span>
    </template>
    <span v-if="planning">{{t('规划命名槽 · 待业务视图绑定','Planned slot · Awaiting view binding')}}</span>
    <span v-else-if="!summary">{{t('暂无源码摘要','Source summary unavailable')}}</span>
    <span v-if="expert" class="tags">
      <code v-for="item in summary?.components" :key="item">&lt;{{item}} /&gt;</code>
      <span v-for="tag in summary?.controls" :key="tag">{{tag}}</span>
      <span v-for="text in summary?.headings" :key="text">{{text}}</span>
    </span>
    <span v-for="(action,i) in block.interactions" :key="action.target+'-'+i" class="action">{{actionLabel(action)}}</span>
  </span>
</template>

<style scoped>
.blueprint {display:grid; grid-template-columns:minmax(0,1fr); gap:.35em; inline-size:100%; color:var(--ui-text-secondary); font-size:.9em}
.heading,.tags {display:flex; align-items:center; flex-wrap:wrap; gap:.25em .4em}
strong {font-size:1.1em; font-weight:650; color:var(--ui-text-primary)}
.size {margin-inline-start:auto; font-variant-numeric:tabular-nums}
.tags > *, .size {min-inline-size:0; border-radius:.35em; padding:.12em .35em; background:var(--ui-bg-subtle)}
.description {display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.count {margin-inline-start:auto;border-radius:1em;padding:.1em .5em;background:var(--ui-brand);color:var(--ui-text-inverse)}
.miniature {display:grid;gap:.35em;grid-template-columns:repeat(3,minmax(0,1fr));color:var(--ui-brand);min-height:3.5em}
.miniature i {border-radius:.25em;border:1px solid color-mix(in oklab,currentColor 40%,transparent);background:color-mix(in oklab,currentColor 8%,transparent)}
[data-miniature=cards] i {border-top:.4em solid currentColor}
[data-miniature=table] {gap:2px;grid-template-columns:2fr 1fr 1fr}
[data-miniature=table] i:nth-child(-n+3),[data-miniature=nav] i:first-child {background:color-mix(in oklab,currentColor 40%,transparent)}
[data-miniature=form] {grid-template-columns:1fr 1fr}
[data-miniature=form] i:last-child {width:65%;background:currentColor}
[data-miniature=list] {grid-template-columns:1fr}
[data-miniature=list] i {border-inline-start:.75em solid currentColor}
[data-miniature=list] i:nth-child(2) {width:78%}
[data-miniature=nav] {grid-template-columns:repeat(3,1fr);align-items:center}
[data-miniature=nav] i {height:1.9em;border-bottom:3px solid currentColor}
.tags code,.action {color:var(--ui-brand)}
.action {font-weight:600}
@container block (width < 11em) {
  .size,.description {display:none}
  .heading {align-items:start}
  strong {font-size:1em}
}
@container block (width < 6em) {
  .count {order:-1}
  strong {inline-size:100%}
}
@media (forced-colors:active) {
  .tags > *, .size {border:1px solid ButtonText}
}
</style>
