<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { UiBadge, UiButton, UiCard, UiToolbar } from '@ui-manager/components'
import { t, lang } from '../../preferences'
import ListDetail from './ListDetail.vue'
import SortableTable from './SortableTable.vue'
import NumberTransition from './NumberTransition.vue'

export type Sample = { id: string; name: string; screens: number; progress: number; note: string }
defineProps<{ disabled:boolean }>()

const pilots = [
  { id:'list', zh:'列表与详情', en:'List & detail', source:'Nuxt Dashboard' },
  { id:'table', zh:'排序表格', en:'Sortable table', source:'Vue Core · W3C APG' },
  { id:'number', zh:'数值过渡', en:'Number transition', source:'VueUse' },
] as const
const mode = ref<typeof pilots[number]>(pilots[0])
const query = ref('')
const input = ref<HTMLInputElement>()
watch(mode, () => { query.value = '' })
const rows = computed<Sample[]>(() => [
  { id:'inbox', name:t('收件箱','Inbox'), screens:12, progress:75,
    note:t('将未读消息置顶，选中消息后在右侧阅读正文。','Pin unread messages and read the selected message in the adjacent pane.') },
  { id:'library', name:t('素材库','Assets'), screens:8, progress:50,
    note:t('按文件类型筛选素材，打开预览时保留当前筛选。','Filter assets by type and keep the filter when opening a preview.') },
  { id:'calendar', name:t('日历','Calendar'), screens:4, progress:100,
    note:t('选择日期查看当天安排，返回月视图时保留日期。','Choose a day to review events and keep it selected in the month view.') },
  { id:'settings', name:t('偏好设置','Preferences'), screens:16, progress:25,
    note:t('将显示选项分组，切换主题后即时预览。','Group display options and preview theme changes immediately.') },
].filter(row => row.name.toLowerCase().includes(query.value.trim().toLowerCase())))
</script>

<template>
  <UiCard>
    <template #header>
      <UiToolbar :label="t('选择交互试点','Choose an interactive pilot')">
        <UiButton v-for="pilot in pilots" :key="pilot.id" :data-pilot="pilot.id"
          :variant="mode.id===pilot.id ? 'primary' : 'quiet'" :aria-pressed="mode.id===pilot.id" @click="mode=pilot">
          {{ pilot[lang] }}
        </UiButton>
      </UiToolbar>
      <p>{{ t('仅隔离交互预览，不改项目，也不自动安装依赖。','Isolated preview only. No project changes or automatic dependency installs.') }}</p>
    </template>
    <div class="intro-row">
      <h2>{{ mode.id==='number' ? t('完成进度','Completion') : t('页面进度','Page progress') }}</h2>
      <UiBadge>{{ mode.source }}</UiBadge>
    </div>
    <div v-if="mode.id!=='number'" class="filters">
      <input ref="input" v-model="query" type="search" data-pilot-filter :aria-label="t('筛选页面','Filter pages')"
        :placeholder="t('按页面名称筛选','Filter by page name')">
      <UiButton variant="secondary" :disabled="!query" @click="query=''; input?.focus()">{{ t('清除','Clear') }}</UiButton>
    </div>
    <ListDetail v-if="mode.id==='list'" :rows="rows" />
    <SortableTable v-else-if="mode.id==='table'" :rows="rows" />
    <NumberTransition v-else :disabled="disabled" />
  </UiCard>
</template>

<style scoped>
.intro-row,.filters { display:flex; align-items:center; gap:.6rem }
.intro-row { justify-content:space-between; flex-wrap:wrap; padding-block-start:var(--ui-gap); border-top:1px solid var(--rule) }
input {
  flex:1; min-block-size:2.5rem; padding-inline:.75rem; color:var(--ui-text-primary);
  border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); background:var(--ui-bg-surface)
}
</style>
