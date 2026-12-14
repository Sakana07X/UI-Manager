<script setup lang="ts">
import type { Tone } from './types'

const { tone = 'neutral' } = defineProps<{ tone?: Tone | 'neutral' | 'brand'; label?: string }>()
</script>

<template>
  <span class="uic uic-badge" :data-tone="tone"><slot>{{ label }}</slot></span>
</template>
