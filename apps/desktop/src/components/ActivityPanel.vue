<script setup lang="ts">
import { onActivated, onDeactivated, onUnmounted, ref, watch } from 'vue'
import { UiCard, UiDrawer } from '@ui-manager/components'
import { expert, t } from '../preferences'
import { native, status, statusUnavailable, readStatus, type ActivityEvent } from '../host'

type Activity = ActivityEvent & {key:string}
type Usage = Partial<Record<'calls'|'bytes'|'estimatedTokens'|'context'|'results', number | null>>
function rows(items:ActivityEvent[]) {
  return items.slice(0,8).map((item,i) => ({...item, key:(items.length - i) + ':' + item.command}))
}
const events = ref<Activity[]>([])
const usage = ref<Usage>()
const open = ref(false)
const failed = ref(false)
let timer: number | undefined
if (native) watch(status, value => {
  const feed = value?.activity
  failed.value = !!value && !Array.isArray(feed?.events)
  events.value = Array.isArray(feed?.events) ? rows(feed.events) : []
  usage.value = feed?.usage ?? undefined
}, { immediate:true })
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
const count = (n?:number | null) => n == null ? t('未知','Unknown') : n.toLocaleString()
</script>

<template>
  <UiCard class="panel activity-panel">
    <header class="bar">
      <div>
        <h2>{{ t('最近活动', 'Recent activity') }}</h2>
        <p v-if="events.length">{{ events[0]?.page ?? t('项目','Project') }} · {{ events[0]?.entry ?? t('未知入口','Unknown source') }} · {{ events[0]?.command }}</p>
        <p v-else-if="!status && !statusUnavailable">{{ t('正在读取项目活动…','Loading project activity…') }}</p>
        <p v-else>{{ failed || statusUnavailable ? t('当前环境无法读取项目活动。','Project activity is unavailable here.') :
          t('尚未读取到此工作区的活动。','No activity recorded for this workspace yet.') }}</p>
      </div>
      <button type="button" aria-haspopup="dialog" @click="open = true">{{ t('任务用量', 'Task usage') }}</button>
    </header>
    <p v-if="native">{{ t('仅展示本次桌面会话。','Only this desktop session is shown.') }}</p>
    <p v-if="expert">{{ t('可见返回内容估算','Estimated visible responses') }} · {{ count(usage?.estimatedTokens) }}</p>
    <UiDrawer v-model:open="open" :title="t('任务用量', 'Task usage')" :close-label="t('关闭','Close')">
      <p>{{ t('仅估算本项目最近任务的工具返回内容，不等于模型账单或剩余额度。','Only returned payloads of the latest task are estimated. This is not a bill or quota balance.') }}</p>
      <dl class="usage">
        <dt>{{ t('模型实际用量','Actual model usage') }}</dt><dd>{{ t('未知','Unknown') }}</dd>
        <dt>{{ t('调用次数','Calls') }}</dt><dd>{{ count(usage?.calls) }}</dd>
        <dt>{{ t('返回字节','Returned bytes') }}</dt><dd>{{ count(usage?.bytes) }}</dd>
        <dt>{{ t('上下文估算','Context estimate') }}</dt><dd>{{ count(usage?.context) }}</dd>
        <dt>{{ t('结果估算','Result estimate') }}</dt><dd>{{ count(usage?.results) }}</dd>
        <dt>{{ t('合计估算','Estimated tokens') }}</dt><dd>{{ count(usage?.estimatedTokens) }}</dd>
      </dl>
      <p v-if="usage">{{ t('按返回内容估算：ASCII 字符计 ¼，其余字符计 1，向上取整。','Per response: ¼ per ASCII character and 1 per other character, rounded up.') }}</p>
      <h3>{{ t('近期命令','Recent commands') }}</h3>
      <p>{{ t('命令成功不代表当前版本通过检查。','Successful commands do not certify the current revision.') }}</p>
      <ol class="activity-list">
        <li v-for="item in events" :key="item.key">
          <code>{{ item.entry ?? '—' }} / {{ item.command }}</code>
          <span v-if="item.duration != null">{{ item.duration }} ms</span>
          <span>{{ item.ok ? t('已完成','Completed') : t('未完成','Incomplete') }}</span>
        </li>
      </ol>
    </UiDrawer>
  </UiCard>
</template>
