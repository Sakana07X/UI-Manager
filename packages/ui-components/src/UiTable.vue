<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { Column, Row, SortOrder } from './types'
const props = withDefaults(defineProps<{
  loadingLabel?: string; emptyLabel?: string
  caption: string; columns: Column[]; rows: Row[]; rowKey?: string; loading?: boolean
}>(), { rowKey: 'id', loadingLabel: '正在加载', emptyLabel: '暂无数据' })
defineSlots<{
  [key: `cell-${string}`]: (props: { value: unknown; row: Row }) => unknown
  empty?(): unknown
}>()
const emit = defineEmits<{ sort: [key: string, order: SortOrder] }>()
const uid = useId()
const key = ref('')
const direction = ref<SortOrder>('ascending')
const collator = new Intl.Collator('zh-CN', { numeric: true })
function cellSlot(key: string): `cell-${string}` { return `cell-${key}` }
function sort(column: Column) {
  direction.value = key.value === column.key && direction.value === 'ascending' ? 'descending' : 'ascending'
  key.value = column.key
  emit('sort', key.value, direction.value)
}
const sorted = computed(() => {
  const field = key.value
  if (!field || !props.columns.some(c => c.key === field && c.sortable)) return props.rows
  const order = direction.value === 'ascending' ? 1 : -1
  return [...props.rows].sort((a, b) => {
    const x = a[field], y = b[field]
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return order * (typeof x === 'number' && typeof y === 'number'
      ? x - y : collator.compare(String(x), String(y)))
  })
})
</script>

<template>
  <div class="uic uic-table" role="region" :aria-labelledby="uid" tabindex="0">
    <table :aria-busy="loading">
      <caption :id="uid">{{ caption }}</caption>
      <thead><tr>
        <th v-for="col in columns" :key="col.key" scope="col" :aria-sort="key === col.key ? direction : undefined">
          <button v-if="col.sortable" type="button" @click="sort(col)">
            {{ col.label }}<span aria-hidden="true">{{ key !== col.key ? '↕' : direction === 'ascending' ? '↑' : '↓' }}</span>
          </button>
          <template v-else>{{ col.label }}</template>
        </th>
      </tr></thead>
      <tbody v-if="loading">
        <tr v-for="n in 3" :key="n" aria-hidden="true">
          <td v-for="col in columns" :key="col.key"><span class="uic-skeleton"></span></td>
        </tr>
      </tbody>
      <tbody v-else-if="sorted.length">
        <tr v-for="(row, i) in sorted" :key="String(row[rowKey] ?? i)">
          <td v-for="col in columns" :key="col.key">
            <slot :name="cellSlot(col.key)" :value="row[col.key]" :row="row">{{ row[col.key] ?? '—' }}</slot>
          </td>
        </tr>
      </tbody>
      <tbody v-else><tr><td :colspan="columns.length"><slot name="empty">{{ emptyLabel }}</slot></td></tr></tbody>
    </table>
    <span class="uic-sr" role="status">{{ loading ? loadingLabel : '' }}</span>
  </div>
</template>
