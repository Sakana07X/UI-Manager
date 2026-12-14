<script setup lang="ts">
import { ref, watch } from 'vue'
import { retire, type MotionLevel } from './motion'

const props = withDefaults(defineProps<{
  open: boolean
  level?: MotionLevel
  trigger?: HTMLElement | null
}>(), { level: 'subtle' })
const root = ref<HTMLElement>()
watch(() => props.open, open => {
  if (!open && root.value) retire(root.value, props.trigger)
}, { flush: 'pre' })
</script>

<template>
  <div ref="root" class="uim-collapse" :data-motion="level" :data-open="open"
    :inert="!open" :aria-hidden="!open">
    <div class="uim-collapse-track"><slot /></div>
  </div>
</template>
