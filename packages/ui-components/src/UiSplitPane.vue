<script setup lang="ts">
import { computed } from 'vue'

const { min = 20, max = 80 } = defineProps<{ label: string; min?: number; max?: number }>()
const model = defineModel<number>({ default: 35 })
const lower = computed(() => Math.max(0, Math.min(100, min)))
const upper = computed(() => Math.max(lower.value, Math.min(100, max)))
const clamp = (value: number) => Math.max(lower.value, Math.min(upper.value, value))
const ratio = computed(() => clamp(model.value))

function adjust(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const rtl = (event.currentTarget as HTMLElement).matches(':dir(rtl)')
  const step = (event.shiftKey ? 10 : 5) * (rtl ? -1 : 1)
  switch (event.key) {
    case 'Home': model.value = lower.value; break
    case 'End': model.value = upper.value; break
    case 'ArrowLeft': model.value = clamp(ratio.value - step); break
    case 'ArrowRight': model.value = clamp(ratio.value + step); break
    default: return
  }
  event.preventDefault()
}

let grabOffset = 0
function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const handle = event.currentTarget as HTMLElement
  grabOffset = event.clientX - handle.getBoundingClientRect().left
  handle.setPointerCapture(event.pointerId)
}

function drag(event: PointerEvent) {
  const handle = event.currentTarget as HTMLElement
  if (!event.isPrimary || !handle.hasPointerCapture(event.pointerId)) return
  const rect = handle.parentElement!.getBoundingClientRect()
  const width = rect.width - handle.offsetWidth
  const x = event.clientX - grabOffset - rect.left
  const offset = handle.matches(':dir(rtl)') ? width - x : x
  if (width > 0) model.value = clamp(Math.round(100 * offset / width))
}
</script>

<template>
  <div class="uic uic-split-pane" :style="{ '--uc-start': ratio + 'fr', '--uc-end': (100 - ratio) + 'fr' }">
    <div><slot name="start" /></div>
    <div role="separator" tabindex="0" aria-orientation="vertical" :aria-label="label"
      :aria-valuemin="lower" :aria-valuemax="upper" :aria-valuenow="ratio"
      @keydown="adjust" @pointerdown="start" @pointermove="drag" />
    <div><slot name="end" /></div>
  </div>
</template>
