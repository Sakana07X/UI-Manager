<script setup lang="ts">
import { computed } from 'vue'
const props = withDefaults(defineProps<{
  name: string
  sprite?: string
  label?: string
  size?: string | number
}>(), { sprite: './icons-sprite.svg', size: '1em' })
const href = computed(() => {
  if (!/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/.test(props.name)) throw new Error('Expected pack:icon')
  return props.sprite + '#' + props.name
})
</script>

<template>
  <svg class="uic uic-icon" :role="label ? 'img' : undefined" :aria-label="label"
    :aria-hidden="!label || undefined" :width="size" :height="size" focusable="false">
    <use :href="href" />
  </svg>
</template>
