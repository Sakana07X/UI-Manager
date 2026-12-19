<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const active = ref(false)
</script>

<template>
  <div class="playable moments" data-demo="visible-focus" :data-static="props.config.blocked" :style="props.config.variables">
    <button class="pill" type="button" :aria-pressed="active" @click="active=!active">
      {{ props.config.english?'Focus here':'聚焦此处' }}
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.pill:focus { outline:2px solid var(--accent); outline-offset:calc(2px + 1px * var(--gain)); transition:outline-offset var(--time) var(--curve) }
.pill[aria-pressed=true] { background:var(--accent); color:var(--ui-moment-page) }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
