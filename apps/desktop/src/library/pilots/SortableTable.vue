<script setup lang="ts">
import { computed, ref } from 'vue'
import { Label } from 'reka-ui'

const props = defineProps<{ english?:boolean }>()
const t = (zh:string,en:string) => props.english ? en : zh
const query = ref('')
const input = ref<HTMLInputElement>()
const rows = computed(() => [
  { id:'inbox', name:t('收件箱','Inbox'), screens:12, progress:75 },
  { id:'library', name:t('素材库','Assets'), screens:8, progress:50 },
  { id:'calendar', name:t('日历','Calendar'), screens:4, progress:100 },
  { id:'settings', name:t('偏好设置','Preferences'), screens:16, progress:25 },
].filter(row => row.name.toLowerCase().includes(query.value.trim().toLowerCase())))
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
const sorted = computed(() => rows.value.toSorted((a,b) => {
  const key = column.value
  const order = key === 'name' ? a.name.localeCompare(b.name,props.english?'en':'zh') : a[key] - b[key]
  return ascending.value ? order : -order
}))
</script>

<template>
  <div class="sample">
    <div class="filters">
      <Label>
        <input ref="input" v-model="query" type="search" data-pilot-filter :aria-label="t('筛选页面','Filter pages')"
          :placeholder="t('按页面名称筛选','Filter by page name')">
      </Label>
      <button type="button" :disabled="!query" @click="query=''; input?.focus()">{{ t('清除','Clear') }}</button>
    </div>
    <table>
      <caption>{{ t('点击表头或按回车、空格排序。','Click a header or press Enter or Space to sort.') }}</caption>
      <thead>
        <tr>
          <th v-for="label in columns" :key="label.id" scope="col"
            :aria-sort="column===label.id ? (ascending ? 'ascending' : 'descending') : undefined">
            <button type="button" :aria-description="t('可排序','Sortable')" @click="sort(label.id)">
              {{ english ? label.en : label.zh }} <span aria-hidden="true">{{ column===label.id ? (ascending ? '↑' : '↓') : '↕' }}</span>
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
  </div>
</template>

<style scoped>
.sample { width:min(100%,44rem); container-type:inline-size; font-size:.9rem; overflow-wrap:anywhere }
.filters { display:flex; gap:.5rem; margin-bottom:.65rem }
.filters label { flex:1; min-width:0 }
input { width:100%; box-sizing:border-box; padding:.65rem; border:1px solid var(--ui-border-default,ButtonBorder); border-radius:.45rem; color:inherit; background:var(--ui-bg-canvas,Canvas); font:inherit }
button { font:inherit; color:inherit; background:none; border:none; cursor:pointer }
.filters button { width:auto; color:var(--ui-brand,LinkText) }
.filters button:disabled { opacity:.55; cursor:default }
table { inline-size:100%; border-collapse:collapse; font-variant-numeric:tabular-nums }
caption { caption-side:bottom; text-align:start; color:var(--ui-text-secondary); padding-block-start:.75rem }
thead { background:var(--ui-bg-subtle) }
[aria-sort] { color:var(--ui-brand); background:var(--accent-wash) }
button { inline-size:100%; min-block-size:2.75rem; padding-inline:.2rem; font-weight:650 }
th,td { text-align:center; padding:0; border-bottom:1px solid var(--rule) }
tbody :is(th,td) { padding:.75rem .2rem }
tbody tr:hover { background:var(--ui-bg-subtle) }
</style>
