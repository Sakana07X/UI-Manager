<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { UiBadge, UiButton } from '@ui-manager/components'
import { appendGoal, groups, useCopy, useDesignKit } from '../library/kit/useDesignKit'
import { lang, t } from '../preferences'

defineProps<{ blocked:boolean }>()
const goal = defineModel<string>('goal', { required:true })
const { items, count, studioGoalSummary, exportExecutableBrief } = useDesignKit()
const { copy, copied, fallback, reset } = useCopy()
const manual = ref<HTMLElement>()
const summary = computed(() => studioGoalSummary(lang.value))
const included = computed(() => goal.value.split('\n').includes(summary.value))
const atLimit = ref(false)
function applyGoal() {
  const next = appendGoal(goal.value, summary.value)
  atLimit.value = next === goal.value
  if (!atLimit.value) goal.value = next
}
watch([goal,items,lang], () => { atLimit.value = false })
watch([items,lang], reset, { flush:'sync' })
watch(fallback, () => manual.value?.focus(), { flush:'post' })
</script>

<template>
  <details v-if="count" data-studio-kit open>
    <summary>{{ t('当前选品','Design kit') }} · {{ count }}</summary>
    <div class="studio-line">
      <UiBadge v-for="group in groups(items)" :key="group.kind">{{ group.label[lang] }} · {{ group.entries.length }}</UiBadge>
    </div>
    <p>{{ items.map(item => item.title[lang]).join(' · ') }}</p>
    <div class="studio-line">
      <UiButton variant="secondary" :disabled="blocked || included" data-studio-kit-apply @click="applyGoal">
        {{ t('填入设计目标草稿','Add to brief') }}
      </UiButton>
      <UiButton variant="quiet" data-studio-kit-copy @click="copy(exportExecutableBrief(lang),'exec')">
        {{ copied ? t('已复制','Copied') : t('复制可执行交接','Copy implementation brief') }}
      </UiButton>
    </div>
    <small v-if="atLimit" role="status">{{ t('追加选品会超过 1024 字节上限，已保留原文。',
      'Adding items would exceed the 1024-byte limit. Your draft is unchanged.') }}</small>
    <template v-if="fallback">
      <small>{{ t('剪贴板不可用，请手动复制。','Clipboard unavailable. Copy the text below.') }}</small>
      <pre ref="manual" tabindex="0">{{ exportExecutableBrief(lang) }}</pre>
    </template>
  </details>
</template>

<style scoped>
details { border-bottom:1px solid var(--rule); padding-bottom:.65rem }
summary { cursor:pointer }
p { overflow-wrap:anywhere; margin-block:.6rem; color:var(--ui-text-secondary); max-height:6rem; overflow:auto }
pre { user-select:all; white-space:pre-wrap; max-height:14rem; overflow:auto; padding:.6rem; background:var(--ui-bg-surface) }
</style>
