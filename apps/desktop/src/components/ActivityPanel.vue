<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted } from 'vue'
import { UiCard } from '@ui-manager/components'
import ToolIcon from './ToolIcon.vue'
import { t } from '../preferences'
import { native, status, statusUnavailable, readStatus } from '../host'

const events = computed(() => status.value?.activity?.events)
const failed = computed(() => !!status.value && !Array.isArray(events.value))
let timer: number | undefined
async function refresh() {
  if (!document.hidden && native) await readStatus()
}
function stop() { clearInterval(timer) }
onActivated(() => {
  refresh()
  timer = window.setInterval(refresh, 8000)
})
onDeactivated(stop)
onUnmounted(stop)
</script>

<template>
  <UiCard class="panel activity-panel">
    <header class="bar">
      <h2><ToolIcon name="activity" /> {{ t('最近活动', 'Recent activity') }}</h2>
      <small v-if="native">{{ t('本次桌面会话','Only this desktop session is shown.') }}</small>
    </header>
    <p v-if="!failed && events?.length" class="latest">
      <code>{{ events[0]?.page ?? t('项目','Project') }} · <template v-if="events[0]?.entry">{{ events[0].entry }} · </template>{{ events[0]?.command }}</code>
      <span :class="events[0]?.ok ? 'pass' : 'warn'">
        {{ events[0]?.ok ? t('已完成','Completed') : t('未完成','Incomplete') }}
      </span>
    </p>
    <p v-else-if="!status && !statusUnavailable">{{ t('正在读取项目活动…','Loading project activity…') }}</p>
    <p v-else>{{ failed || statusUnavailable ? t('当前环境无法读取项目活动。','Project activity is unavailable here.') :
      t('尚未读取到此工作区的活动。','No activity recorded for this workspace yet.') }}</p>
  </UiCard>
</template>

<style scoped>
.bar { flex-wrap:wrap; gap:.5rem }
.activity-panel p { margin:0; color:var(--ui-text-secondary); font-size:var(--small); overflow-wrap:anywhere }
.latest { display: flex; flex-wrap: wrap; gap: .75rem; font-size: var(--small) }
.latest span { font-weight: 600 }
</style>
