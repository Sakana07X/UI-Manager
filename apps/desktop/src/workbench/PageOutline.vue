<script setup lang="ts">
import {computed, nextTick, onActivated, ref} from 'vue'
import {UiCard} from '@ui-manager/components'
import {project as workspace, selectedPage} from '../host'
import {t} from '../preferences'
import {blockTitle, slots, type DocumentState, type Page} from './model'
import StudioPages from './StudioPages.vue'
import type {ReviewNotes} from '../review/useReviewNotes'

const props=defineProps<{
  pages:Pick<Page,'id'|'title'>[]; page:Page; project?:DocumentState; active?:string
  notes?:ReviewNotes; counts?:Map<string,number>
}>()
const current=defineModel<string>('current',{required:true})
const search=defineModel<string>('search',{default:''})
const emit=defineEmits<{select:[id:string]}>()
const field=ref<HTMLInputElement>()
const listed=computed(()=>{
  const records=new Map(workspace.value?.pages.map(item=>[item.id,item]))
  const q=search.value.toLowerCase().trim().replaceAll('\\','/')
  return props.pages.filter(item=>[item.title,item.id,records.get(item.id)?.view,props.project?.routes[item.id],records.get(item.id)?.route]
    .join(' ').toLowerCase().includes(q))
})
const outline=computed(()=>[...slots(props.page),...props.page.overlays].map(block=>({
  id:block.id,title:blockTitle(block,props.project?.slotSummaries?.[props.page.id]?.slots[block.id]),
})))
function chooseMatch(e:KeyboardEvent) {
  if (!props.notes?.queue.busy && !e.isComposing && listed.value.length===1) current.value=listed.value[0]!.id
}
onActivated(async ()=>{
  await nextTick()
  if(!listed.value.some(p=>p.id===current.value))search.value=''
})
</script>

<template>
  <UiCard class="studio-panel page-map">
    <section>
      <h2 :title="project?.shell">{{ t('页面','Pages') }}</h2>
      <template v-if="pages.length>8">
        <small role="status" class="page-count">{{search.trim()
          ? t('匹配 '+listed.length+' 页',listed.length+(listed.length===1?' match':' matches'))
          : t('共 '+pages.length+' 页',pages.length+' pages')}}</small>
        <input type="search" ref="field" v-model="search" data-studio-filter @keydown.enter="chooseMatch"
          :aria-label="t('筛选站点页面','Filter site pages')" :placeholder="t('页面、路径或 ID','Page, path or ID')">
        <button type="button" v-if="search" @click="search='';field?.focus()">{{t('清空筛选','Clear filter')}}</button>
      </template>
      <StudioPages v-if="listed.length" v-model="current" :pages="listed" :routes="project?.routes ?? {}" :busy="notes?.queue.busy"/>
      <span v-else>{{t('没有匹配页，当前编辑页未变。','No match. Your active page is unchanged.')}}</span>
      <small v-if="notes && selectedPage?.view" data-review-file>{{selectedPage.view}}</small>
    </section>
    <section class="outline">
      <h2>{{t('区块大纲','Page outline')}}</h2>
      <button v-if="notes" type="button" data-outline="" :aria-pressed="active===''" :disabled="notes.queue.busy" @click="emit('select','')">
        {{t('整页批注','Whole page')}} <b v-if="counts?.get('')">{{counts.get('')}}</b>
      </button>
      <button v-for="item in outline" :key="item.id" type="button" :data-outline="item.id" :aria-pressed="active===item.id"
        :disabled="notes?.queue.busy" @click="emit('select',item.id)">
        <span>{{item.title}}</span>
        <small v-if="notes?.targets.drafts?.has(item.id)">{{t('草稿','Draft')}}</small>
        <b v-if="counts?.get(item.id)">{{counts.get(item.id)}}</b>
      </button>
      <small v-if="notes?.queue.cursor">{{t('仅统计已加载批注','Counts include loaded notes only')}}</small>
    </section>
    <slot/>
  </UiCard>
</template>

<style scoped>
section {display:grid;grid-template-columns:minmax(0,1fr);gap:.375rem;font-size:.875rem}
.outline {border-top:1px solid var(--rule);padding-block-start:.75rem}
.outline button {display:flex;align-items:center;gap:.4rem;padding:.375rem .5rem;text-align:start;border-color:transparent;background:transparent}
.outline button::before {content:'';flex:none;inline-size:.5rem;block-size:.5rem;border:1px solid currentColor;border-radius:2px}
.outline button[aria-pressed=true] {background:var(--accent-wash);color:var(--ui-brand);font-weight:600}
b {margin-inline-start:auto;border-radius:1rem;background:var(--ui-brand);color:var(--ui-text-inverse);padding-inline:.45rem}
.page-count {color:var(--ui-text-secondary);font-variant-numeric:tabular-nums}
</style>
