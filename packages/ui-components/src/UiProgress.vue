<script setup lang="ts">
import { computed } from 'vue'
const props = withDefaults(defineProps<{ value?: number; max?: number; label: string }>(), { max: 100 })
const limit = computed(() => Math.max(1, props.max))
const amount = computed(() => props.value == null ? undefined : Math.max(0, Math.min(limit.value, props.value)))
</script>

<template>
  <label class="uic uic-progress">
    <span>{{ label }}</span>
    <span v-if="amount !== undefined">{{ Math.round(100 * amount / limit) }}%</span>
    <progress :aria-label="label" :max="limit" :value="amount"></progress>
  </label>
</template>
