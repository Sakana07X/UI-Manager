<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { UiBadge } from '@ui-manager/components'
import { t } from '../../preferences'
import type { Sample } from './InteractivePilots.vue'

const { rows } = defineProps<{ rows: Sample[] }>()
const selected = ref(rows[0]?.id)
const reading = ref(false)
const list = ref<HTMLElement>()
const back = ref<HTMLButtonElement>()
const active = computed(() => rows.find(row => row.id === selected.value))
watch(active, row => {
  if (row) return
  selected.value = undefined
  reading.value = false
})

function focusRow() {
  list.value?.querySelector<HTMLButtonElement>('[aria-current=true]')?.focus()
}

async function choose(row: Sample) {
  selected.value = row.id
  reading.value = true
  await nextTick()
  if (back.value?.getClientRects().length) back.value.focus()
  else focusRow()
}

function step(event: KeyboardEvent, delta: number) {
  const focused = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-pilot-row]')
  const id = focused?.dataset.pilotRow ?? selected.value
  const index = rows.findIndex(row => row.id === id)
  const next = rows[index + delta]
  if (next) void choose(next)
}

async function close() {
  reading.value = false
  await nextTick()
  focusRow()
}
</script>

<template>
  <p v-if="!rows.length" role="status">{{ t('没有匹配的页面','No matching pages') }}</p>
  <div v-else class="pages" :class="{ reading }" @keydown.down.prevent="step($event, 1)" @keydown.up.prevent="step($event, -1)"
    @keydown.esc.stop.prevent="close">
    <div ref="list" class="items" role="group" :aria-label="t('页面','Pages')">
      <button v-for="row in rows" :key="row.id" type="button" :data-pilot-row="row.id"
        :aria-current="row.id===selected" @click="choose(row)">
        {{ row.name }} <span>{{ row.progress }}%</span>
      </button>
    </div>
    <article v-if="active" :data-pilot-detail="active.id" aria-live="polite">
      <button ref="back" class="back" type="button" @click="close">← {{ t('返回列表','Back to list') }}</button>
      <UiBadge tone="brand">{{ active.screens }} {{ t('个界面','screens') }}</UiBadge>
      <h3>{{ active.name }} · {{ active.progress }}%</h3>
      <progress :value="active.progress" max="100" :aria-label="t('完成进度','Completion')" />
      <p>{{ active.note }}</p>
    </article>
    <p v-else role="status">{{ t('选择页面查看详情','Select a page to see details') }}</p>
  </div>
  <p v-if="rows.length">{{ t('选择一项后，用 ↑ ↓ 切换页面。','Select a page, then use ↑ ↓ to switch pages.') }}</p>
</template>

<style scoped>
.pages { display:grid; grid-template-columns:minmax(10rem,34%) 1fr; gap:var(--ui-gap) }
.items { display:grid; gap:.25rem }
.items button { display:flex; align-items:center; justify-content:space-between; min-block-size:2.75rem; gap:.5rem }
.items button:hover { background:var(--ui-bg-subtle) }
.items button[aria-current=true] { background:var(--accent-wash); color:var(--ui-brand); font-weight:650; border-inline-start:3px solid currentColor }
article { padding:var(--ui-gap); background:var(--ui-bg-canvas); border-radius:var(--ui-control-radius) }
h3 { margin-block:.75rem .25rem }
progress { width:100%; height:.6rem }
.back { display:none }
@container (width < 36rem) {
  .pages { display:block }
  .reading .items,.pages:not(.reading) article,.pages > p { display:none }
  .back { display:block; color:var(--ui-brand); margin-block-end:.75rem; padding-inline:0 }
}
</style>
