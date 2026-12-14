<script setup lang="ts">
import { computed, ref } from 'vue'
import { UiButton, UiCard, UiDrawer } from '@ui-manager/components'
import ToolIcon from './ToolIcon.vue'
import { expert, t } from '../preferences'
import { status } from '../host'

type Usage = Partial<Record<'calls'|'bytes'|'estimatedTokens'|'context'|'results', number | null>>
const open = ref(false)
const usage = computed<Usage | null | undefined>(() => status.value?.activity?.usage)
const events = computed(() => {
  const items = status.value?.activity?.events
  if (!Array.isArray(items)) return []
  return items.slice(0,8).map((item,i) => ({...item, key:(items.length - i) + ':' + item.command}))
})
const count = (n?:number | null) => n == null ? t('未知','Unknown') : n.toLocaleString()
</script>

<template>
  <UiCard>
    <header class="bar">
      <h2>{{ t('最近任务','Latest task') }}</h2>
      <UiButton variant="quiet" aria-haspopup="dialog" @click="open = true">
        {{ t('任务用量','Task usage') }}<ToolIcon name="chevron-right" size="1rem" />
      </UiButton>
    </header>
    <p>{{ t('模型实际用量','Actual model usage') }} · {{ t('未知','Unknown') }}</p>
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

<style scoped>
.usage {
  display: grid; grid-template-columns: 1fr auto; align-items: center;
  gap: .55rem; margin-block: var(--ui-gap); font-variant-numeric: tabular-nums;
}
.activity-list { list-style: none; padding: 0 }
.activity-list li {
  display: flex; flex-wrap: wrap; justify-content: space-between; gap: .5rem;
  padding-block: .625rem; border-block-end: 1px solid var(--rule);
}
</style>
