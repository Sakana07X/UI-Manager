<script setup lang="ts">
import { computed, ref } from 'vue'
import { UiToolbar } from '@ui-manager/components'
import type { catalog } from '../../components/references'
import { sources } from '../../components/references'
import SourcePattern from '../../components/SourcePattern.vue'
import { lang, t } from '../../preferences'

const props = defineProps<{ entries:typeof catalog.entries }>()
const filter = ref('all')
const categories = [
  {id:'all',zh:'全部',en:'All'}, {id:'grid',zh:'真实空间网格',en:'Spatial grids'},
  {id:'flow',zh:'页面区块流',en:'Section flows'},
]
const ordered = props.entries.map(entry=>({entry,kind:entry.geometry?.length?'grid':'flow'}))
  .sort((a,b)=>Number(b.kind==='grid')-Number(a.kind==='grid'))
const search = ref('')
const filters = [...new Set(props.entries.map(item => item.sourceId))].map(id => {
  const rows = props.entries.filter(item => item.sourceId===id)
  return { id, name:sources.get(id)?.name, count:rows.length }
})
const matches = computed(() => {
  const term = search.value.trim().toLowerCase()
  return ordered.filter(({entry:item,kind}) => ['all',kind,item.sourceId].includes(filter.value) &&
    [item.id, item.title.zh, item.title.en, ...item.sections!.flatMap(s => [s.zh,s.en])]
      .join(' ').toLowerCase().includes(term))
})
</script>

<template>
  <div class="filter">
    <UiToolbar :label="t('骨架分类与来源','Layout category and source')">
      <button v-for="item in categories" :key="item.id" type="button" :data-wire-kind="item.id"
        :aria-pressed="filter===item.id" @click="filter=item.id">{{ item[lang] }}</button>
      <button v-for="item in filters" :key="item.id" type="button" :data-wire-source="item.id"
        :aria-pressed="filter===item.id" @click="filter=item.id">{{ item.name }} · {{ item.count }}</button>
    </UiToolbar>
    <input v-model="search" data-wire-search type="search" maxlength="150" :placeholder="t('搜索布局或区块','Search layouts or sections')"
      :aria-label="t('搜索布局或区块','Search layouts or sections')">
    <span role="status">{{ matches.length ? t(matches.length+' 套',matches.length+' layouts') : t('没有匹配的骨架','No matching layouts') }}</span>
  </div>
  <div class="wall">
    <article v-for="{entry} in matches" :key="entry.id" class="sample" :data-wireframe="entry.id">
      <h3>{{ entry.title[lang] }}</h3>
      <SourcePattern :sections="entry.sections" :geometry="entry.geometry" :motion="false" />
      <slot :entry="entry" />
    </article>
  </div>
</template>

<style scoped>
.filter { display:flex; flex-wrap:wrap; align-items:center; gap:.6rem; margin-top:1rem; font-size:.85rem }
button { border:1px solid var(--rule); border-radius:2rem; padding:.5rem .7rem; background:var(--paper); color:var(--ui-text-secondary) }
button:hover,button[aria-pressed=true] { color:var(--ui-brand); background:var(--accent-wash); border-color:currentColor }
button[aria-pressed=true] { font-weight:650 }
input { border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); background:var(--paper);
  padding:.5rem .7rem; min-height:2.5rem; max-width:100%; flex:1 1 14rem }
.filter span { color:var(--ui-text-secondary) }
</style>
