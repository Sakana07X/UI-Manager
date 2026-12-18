<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { UiButton, UiToolbar } from '@ui-manager/components'
import { t } from '../../preferences'

const media = window.matchMedia('(prefers-reduced-motion: reduce)')
const system = ref(media.matches)
const manual = ref(false)
const props = defineProps<{ disabled:boolean }>()
const blocked = computed(() => system.value || props.disabled)
const reduced = computed(() => blocked.value || manual.value)
const target = ref(50)
const value = ref(target.value)
let frame = 0

function updatePreference() {
  system.value = media.matches
}
media.addEventListener('change', updatePreference)
onBeforeUnmount(() => {
  media.removeEventListener('change', updatePreference)
  cancelAnimationFrame(frame)
})

watch([target, reduced], ([end, instant]) => {
  cancelAnimationFrame(frame)
  const start = value.value
  if (instant || start === end) {
    value.value = end
    return
  }
  const since = performance.now()
  function tick(time: number) {
    const fraction = Math.min(1, Math.max(0, (time - since) / 850))
    value.value = end + (start - end) * (1 - fraction) ** 3
    if (fraction < 1) frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}, { flush:'sync' })
</script>

<template>
  <div class="meter">
    <strong aria-hidden="true" data-pilot-value>{{ Math.round(value) }}%</strong>
    <div class="track" aria-hidden="true"><div :style="{ transform:'scaleX(' + value / 100 + ')' }" /></div>
    <span role="status">{{ t('目标','Target') }} · {{ target }}%</span>
  </div>
  <UiToolbar :label="t('目标进度','Target progress')">
    <UiButton v-for="level in [25,50,75,100]" :key="level" :data-target="level" :aria-pressed="target===level"
      :variant="target===level ? 'primary' : 'secondary'" @click="target=level">{{ level }}%</UiButton>
  </UiToolbar>
  <label>
    <input :checked="reduced" :disabled="blocked" @change="manual=!manual" type="checkbox" data-pilot-reduce>
    {{ t('减弱动效','Reduce motion') }}
  </label>
  <p v-if="system">{{ t('系统已启用减弱动效，数值将直接到达目标。','System reduced motion is on. Values change instantly.') }}</p>
  <p v-else-if="disabled">{{ t('当前项目未启用动效，数值将直接到达目标。','Project motion is off. Values change instantly.') }}</p>
  <p v-else>{{ t('连续选择不同目标，比较平滑转向和直接跳转。','Choose targets in quick succession to compare a smooth change of direction with an instant update.') }}</p>
</template>

<style scoped>
.meter { background:var(--ui-bg-canvas); padding:1.5rem; border-radius:var(--panel-radius); text-align:center }
strong { font-size:clamp(2.5rem,7cqi,4rem); font-variant-numeric:tabular-nums; color:var(--ui-brand) }
.track { block-size:.625rem; background:var(--ui-border-subtle); border-radius:1rem; overflow:hidden; margin:.5rem auto 1rem; max-inline-size:32rem }
.track div { block-size:100%; background:var(--ui-brand); transform-origin:left }
label { display:flex; align-items:center; gap:.5rem; min-block-size:2.5rem; cursor:pointer; justify-self:start }
input { width:1.125rem; height:1.125rem }
</style>
