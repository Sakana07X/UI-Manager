<script setup lang="ts">
import {computed,nextTick,ref} from 'vue'
import {UiBadge,UiButton} from '@ui-manager/components'
import {pageId} from '../../host'
import {t} from '../../preferences'
import BindingStatus from '../BindingStatus.vue'
import {limit,type Entry} from '../bindingBatch'
import {group,groups,labels,reasons,type BindingFilter} from './useBindingFilter'

const {selection,blocked,busy}=defineProps<{selection:BindingFilter;blocked:boolean;busy:boolean}>()
const emit=defineEmits<{choose:[id:string]}>()
const {filter,query,offset,selected,pages,counts,matching,visible,available,room}=selection
const list=ref<HTMLElement>()
const search=ref<HTMLInputElement>()
const canAdd=computed(()=>!blocked && room.value>0)
const selectionHint=computed(()=>{
  const remaining=room.value,count=available.value.length
  if(blocked||count<=remaining)return ''
  if(!remaining)return t('本批已选满 '+limit+' 页。请先取消部分勾选，或审阅已选页面。',
    'You’ve reached the limit of '+limit+' pages. Deselect a page or review your selection.')
  return t('可选 '+count+' 页，本批最多再选 '+remaining+' 页。请逐项勾选。',
    count+' eligible pages, but you can add only '+remaining+' more. Select them individually.')
})
function restoreCheckbox(index:number){
  const checks=list.value?.querySelectorAll<HTMLInputElement>('input:enabled')
  if(checks?.length)checks[Math.max(0,Math.min(index,checks.length-1))]?.focus()
  else search.value?.focus()
}
function toggle(row:Entry){
  if(row.reason!=='ok' || blocked)return
  if(!selected.value.includes(row.pageId)){
    if(canAdd.value)selected.value.push(row.pageId)
    return
  }
  const index=visible.value.indexOf(row)
  selected.value=selected.value.filter(id=>id!==row.pageId)
  if(filter.value==='selected')void nextTick(()=>restoreCheckbox(index))
}
function chooseVisible(){
  if(canAdd.value && available.value.length<=room.value){
    selected.value.push(...available.value.map(row=>row.pageId))
    void nextTick(first)
  }
}
function clearSelection(){
  selected.value=[]
  void nextTick(()=>search.value?.focus())
}
function go(delta:number){
  offset.value+=delta*limit
  void nextTick(()=>list.value?.focus())
}
function first(){
  // Only a selectable checkbox is a safe search destination. Page links exit
  // this dialog and discard the current selection when activated.
  list.value?.querySelector<HTMLInputElement>('input[type=checkbox]:enabled')?.focus()
}
function searchEnter(event:KeyboardEvent){
  if(event.isComposing)return
  event.preventDefault()
  first()
}
function clearFilters(){
  query.value=''
  filter.value='all'
  void nextTick(()=>search.value?.focus({preventScroll:true}))
}
defineExpose({clearSelection})
</script>

<template>
  <div class="groups" role="group" :aria-label="t('按源码状态筛选','Filter source status')">
    <button v-for="g in groups" :key="g" type="button" :data-binding-group="g" :aria-pressed="filter===g" @click="filter=g">
      {{labels[g]}} <span>{{counts[g]}}</span>
    </button>
  </div>
  <div class="finder">
    <input type="search" v-model="query" ref="search" data-batch-query :aria-label="t('搜索页面、ID 或路径','Search pages, IDs or paths')" :placeholder="t('搜索页面、ID 或路径','Search pages, IDs or paths')" @keydown.enter="searchEnter">
    <UiButton variant="quiet" data-batch-select :aria-describedby="selectionHint?'batch-limit':undefined" :disabled="!canAdd || !available.length || available.length>room" @click="chooseVisible">{{t('选中本页可绑定项','Select eligible on this page')}}</UiButton>
  </div>
  <p v-if="selectionHint" class="explain" role="status" id="batch-limit" data-batch-limit>{{selectionHint}}</p>
  <div v-if="!matching.length" class="finder">
    <p role="status">{{t('没有匹配的页面。','No matching pages.')}}</p>
    <UiButton variant="quiet" @click="clearFilters">{{t('清空筛选','Clear filters')}}</UiButton>
  </div>
  <ul v-else ref="list" tabindex="-1" :aria-label="t('源码核对结果','Source check results')">
    <li v-for="row in visible" :key="row.pageId" :data-binding-row="row.pageId" :data-category="group(row.reason)" :class="{chosen:selected.includes(row.pageId)}">
      <input v-if="row.reason==='ok'" type="checkbox" :aria-label="t('选择 ','Select ')+row.view" :checked="selected.includes(row.pageId)"
        :aria-describedby="selectionHint && !room && !selected.includes(row.pageId)?'batch-limit':undefined"
        :disabled="blocked || (!room && !selected.includes(row.pageId))" @change="toggle(row)">
      <button type="button" class="view-target" :title="t('返回工作区查看，清空本次勾选','View in Workspace and clear this selection')" :aria-label="t('返回工作区查看并清空本次勾选：','View in Workspace and clear this selection: ')+row.view" :aria-current="row.pageId===pageId?'page':undefined" @click="emit('choose',row.pageId)">
        <bdi>{{pages.get(row.pageId)?.title}} · {{row.pageId}}</bdi>
        <code>{{row.view}}</code>
      </button>
      <UiBadge v-if="row.reason==='ok' || row.reason==='bound'" class="reason"
        :tone="row.reason==='ok'?'brand':'success'" :label="reasons[row.reason]" />
      <span v-else class="reason description">{{reasons[row.reason]}}</span>
      <BindingStatus v-if="row.reason==='syntax'||row.reason==='unsupported'" compact class="inline-check"
        :id="row.pageId" :view="row.view" :paused="busy"/>
    </li>
  </ul>
  <div class="pager">
    <span role="status">{{matching.length?offset+1:0}}–{{offset+visible.length}} {{t('项，共','of')}} {{matching.length}} {{t('项','results')}}</span>
    <UiButton variant="quiet" :disabled="!offset" @click="go(-1)">{{t('上一页','Previous')}}</UiButton>
    <UiButton variant="quiet" :disabled="offset+limit>=matching.length" @click="go(1)">{{t('下一页','Next')}}</UiButton>
  </div>
  <p v-if="selected.length" class="explain" data-batch-selection>{{t('已选','Selected')}} {{selected.length}} · {{selected.map(id=>pages.get(id)?.view).join(' · ')}}</p>
</template>

<style scoped>
.finder,.groups,.pager {display:flex;align-items:center;flex-wrap:wrap;gap:.3rem .625rem}
.pager {color:var(--ui-text-secondary);font-size:.8125rem;margin-block-start:.25rem}
.groups {gap:.375rem; margin:.8rem 0}
.groups button {border:1px solid var(--rule); border-radius:var(--ui-control-radius);padding:.35rem .6rem;font-size:.8125rem;min-block-size:2.25rem}
.groups button:enabled:is(:hover,:focus-visible,:active) {border-color:var(--ui-brand)}
.groups button:active:not([aria-pressed=true]) {background:var(--ui-brand-subtle)}
.groups button[aria-pressed=true] {color:var(--ui-text-inverse);background:var(--ui-brand);border-color:var(--ui-brand)}
.groups span {font-weight:650;font-variant-numeric:tabular-nums;margin-inline-start:.2rem}
.finder input {min-inline-size:0; flex:1 1 15rem; padding:.5rem .75rem; background:var(--ui-bg-canvas);color:var(--ui-text-primary);border:1px solid var(--ui-border-default);border-radius:var(--ui-control-radius)}
.finder input::placeholder {color:var(--ui-text-secondary)}
ul {padding:0; margin:.75rem 0 .25rem; list-style:none; border:1px solid var(--rule);border-radius:.625rem}
li {display:grid;grid-template-columns:2rem minmax(0,1fr) minmax(8rem,33%);align-items:center; padding:.5rem .75rem;gap:.125rem .375rem}
li+li {border-block-start:1px solid var(--rule)}
li.chosen {background:var(--ui-brand-subtle)}
li:first-child {border-start-start-radius:.625rem;border-start-end-radius:.625rem}
li:last-child {border-end-start-radius:.625rem;border-end-end-radius:.625rem}
input[type=checkbox] {inline-size:1.5rem;block-size:1.5rem;margin:0;justify-self:center;cursor:pointer;accent-color:var(--ui-brand)}
input:disabled {cursor:not-allowed}
.view-target {display:grid;grid-column:2;padding:.125rem .375rem;border:0;min-block-size:2.75rem;color:var(--ui-text-primary);text-align:start;gap:.1rem;min-inline-size:0;overflow-wrap:anywhere; justify-items:start}
.view-target bdi {font-size:.875rem;font-weight:600;}
.view-target code {font:.8rem/1.4 var(--ui-mono);color:var(--ui-text-secondary);white-space:pre-wrap}
.view-target:is(:hover,:focus-visible) bdi {text-decoration:underline;text-underline-offset:.2em}
.inline-check {grid-column:2/-1;min-inline-size:0;padding-block-start:.375rem}
.inline-check :deep([data-batch-reason-check]) {padding-inline:.375rem}
.reason {justify-self:end}
.description {text-align:end;color:var(--ui-text-secondary);font-size:.8125rem;padding-inline:.375rem}
li[data-category=blocked] .reason {color:var(--ui-danger)}
.pager span {margin-inline-end:auto;font-variant-numeric:tabular-nums}
@media (max-width:42rem){
  .groups {display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
  .groups button {padding-inline:.25rem}
  li {grid-template-columns:1.5rem minmax(0,1fr);padding:.5rem}
  input[type=checkbox] {grid-row:1/3}
  .reason {grid-column:2;justify-self:start}
  .description {text-align:start}
}
@media (max-width:22rem) {
  .groups {grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (forced-colors:active){
  .groups button[aria-pressed=true] {text-decoration:underline 2px; text-underline-offset:.18em}
}
</style>
