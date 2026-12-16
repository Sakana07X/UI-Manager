<script setup lang="ts">
import { computed, ref } from 'vue'
import type { catalog } from '../../components/references'
import { sources } from '../../components/references'
import SourcePattern from '../../components/SourcePattern.vue'
import { lang, t } from '../../preferences'

const props = defineProps<{ entries:typeof catalog.entries }>()
const source = ref('')
const search = ref('')
const filters = [...new Set(props.entries.map(item => item.sourceId))].map(id => {
  const rows = props.entries.filter(item => item.sourceId===id)
  return { id, name:sources.get(id)?.name, count:rows.length, grid:!!rows[0]?.geometry }
})
const matches = computed(() => {
  const term = search.value.trim().toLowerCase()
  return props.entries.filter(item => (!source.value || item.sourceId===source.value) &&
    [item.id, item.title.zh, item.title.en, ...item.sections!.flatMap(s => [s.zh,s.en])]
      .join(' ').toLowerCase().includes(term))
})
</script>

<template>
  <div class="filter">
    <select v-model="source" :aria-label="t('骨架来源','Layout source')" data-wire-source>
      <option value="">{{ t('全部结构','All layouts') }} · {{ entries.length }}</option>
      <option v-for="item in filters" :key="item.id" :value="item.id">
        {{ item.name }} {{ item.grid?t('网格','grids'):t('区块流','flows') }} · {{ item.count }}
      </option>
    </select>
    <input v-model="search" data-wire-search type="search" maxlength="150" :placeholder="t('搜索布局或区块','Search layouts or sections')"
      :aria-label="t('搜索布局或区块','Search layouts or sections')">
    <span role="status">{{ matches.length ? t(matches.length+' 套',matches.length+' layouts') : t('没有匹配的骨架','No matching layouts') }}</span>
  </div>
  <div class="wall">
    <article v-for="entry in matches" :key="entry.id" class="sample" :data-wireframe="entry.id">
      <h3>{{ entry.title[lang] }}</h3>
      <SourcePattern :sections="entry.sections!.map(s=>s[lang])" :geometry="entry.geometry" :motion="false" />
      <slot :entry="entry" />
    </article>
  </div>
</template>

<style scoped>
.filter { display:flex; flex-wrap:wrap; align-items:center; gap:.6rem; margin-top:1rem; font-size:.85rem }
select,input { border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); background:var(--paper);
  padding:.5rem .7rem; min-height:2.5rem; max-width:100%; flex:1 1 14rem }
.filter span { color:var(--ui-text-secondary) }
</style>
