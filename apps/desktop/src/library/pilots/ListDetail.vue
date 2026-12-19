<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Label } from 'reka-ui'

const props = defineProps<{ english?:boolean }>()
const t = (zh:string,en:string) => props.english ? en : zh
const query = ref('')
const input = ref<HTMLInputElement>()
const rows = computed(() => [
  { id:'inbox', name:t('收件箱','Inbox'), screens:12, progress:75,
    note:t('将未读消息置顶，选中消息后在右侧阅读正文。','Pin unread messages and read the selected message in the adjacent pane.') },
  { id:'library', name:t('素材库','Assets'), screens:8, progress:50,
    note:t('按文件类型筛选素材，打开预览时保留当前筛选。','Filter assets by type and keep the filter when opening a preview.') },
  { id:'calendar', name:t('日历','Calendar'), screens:4, progress:100,
    note:t('选择日期查看当天安排，返回月视图时保留日期。','Choose a day to review events and keep it selected in the month view.') },
  { id:'settings', name:t('偏好设置','Preferences'), screens:16, progress:25,
    note:t('将显示选项分组，切换主题后即时预览。','Group display options and preview theme changes immediately.') },
].filter(row => row.name.toLowerCase().includes(query.value.trim().toLowerCase())))
type Sample = typeof rows.value[number]
const selected = ref(rows.value[0]?.id)
const reading = ref(false)
const list = ref<HTMLElement>()
const back = ref<HTMLButtonElement>()
const active = computed(() => rows.value.find(row => row.id === selected.value))
watch(rows, () => {
  if (active.value) return
  selected.value = rows.value[0]?.id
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
  const index = rows.value.findIndex(row => row.id === id)
  const next = rows.value[index + delta]
  if (next) void choose(next)
}

async function close() {
  reading.value = false
  await nextTick()
  focusRow()
}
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
        <small>{{ active.screens }} {{ t('个界面','screens') }}</small>
        <h3>{{ active.name }} · {{ active.progress }}%</h3>
        <progress :value="active.progress" max="100" :aria-label="t('完成进度','Completion')" />
        <p>{{ active.note }}</p>
      </article>
      <p v-else role="status">{{ t('选择页面查看详情','Select a page to see details') }}</p>
    </div>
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
