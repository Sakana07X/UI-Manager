<script setup lang="ts">
import { computed, ref } from 'vue'
import { t, lang } from '../../preferences'
import type { Sample } from './InteractivePilots.vue'

const { rows } = defineProps<{ rows: Sample[] }>()
const columns = [
  { id:'name', zh:'页面', en:'Page' },
  { id:'screens', zh:'界面数', en:'Screens' },
  { id:'progress', zh:'进度', en:'Progress' },
] as const
type Column = typeof columns[number]['id']
const column = ref<Column>('screens')
const ascending = ref(true)
function sort(key: Column) {
  ascending.value = column.value !== key || !ascending.value
  column.value = key
}
const sorted = computed(() => rows.toSorted((a,b) => {
  const key = column.value
  const order = key === 'name' ? a.name.localeCompare(b.name,lang.value) : a[key] - b[key]
  return ascending.value ? order : -order
}))
</script>

<template>
  <table>
    <caption>{{ t('点击表头或按回车、空格排序。','Click a header or press Enter or Space to sort.') }}</caption>
    <thead>
      <tr>
        <th v-for="label in columns" :key="label.id" scope="col"
          :aria-sort="column===label.id ? (ascending ? 'ascending' : 'descending') : undefined">
          <button type="button" :aria-description="t('可排序','Sortable')" @click="sort(label.id)">
            {{ label[lang] }} <span aria-hidden="true">{{ column===label.id ? (ascending ? '↑' : '↓') : '↕' }}</span>
          </button>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in sorted" :key="row.id">
        <th scope="row">{{ row.name }}</th><td>{{ row.screens }}</td><td>{{ row.progress }}%</td>
      </tr>
      <tr v-if="!sorted.length"><td colspan="3"><span role="status">{{ t('没有匹配的页面','No matching pages') }}</span></td></tr>
    </tbody>
  </table>
</template>

<style scoped>
table { inline-size:100%; border-collapse:collapse; font-variant-numeric:tabular-nums }
caption { caption-side:bottom; text-align:start; color:var(--ui-text-secondary); padding-block-start:.75rem }
thead { background:var(--ui-bg-subtle) }
[aria-sort] { color:var(--ui-brand); background:var(--accent-wash) }
button { inline-size:100%; min-block-size:2.75rem; padding-inline:.2rem; font-weight:650 }
th,td { text-align:center; padding:0; border-bottom:1px solid var(--rule) }
tbody :is(th,td) { padding:.75rem .2rem }
tbody tr:hover { background:var(--ui-bg-subtle) }
</style>
