<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const active = ref(false)
const held = ref(false)
function hold(event:PointerEvent) {
  if (!event.isPrimary || event.button!==0) return
  if (event.isTrusted) (event.currentTarget as HTMLButtonElement).setPointerCapture(event.pointerId)
  held.value = true
}
function release() { held.value = false }
onMounted(() => window.addEventListener('blur',release))
onBeforeUnmount(() => window.removeEventListener('blur',release))
</script>

<template>
  <div class="playable moments" data-demo="press-opacity" :data-static="props.config.blocked" :style="props.config.variables">
    <button class="pill" type="button" :aria-pressed="active" @click="active=!active" :data-held="held"
      @pointerdown="hold" @pointerup="release" @pointercancel="release" @lostpointercapture="release"
      @keydown.space="held=true" @keydown.enter="held=true" @keyup="release" @blur="release">
      {{ props.config.english?'Press':'按住试试' }}
    </button>
    <button class="pill" type="button" disabled>{{ props.config.english?'Disabled':'已禁用' }}</button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.pill[data-held=true] { opacity:var(--dim); transition:opacity var(--time) var(--curve) }
.pill[aria-pressed=true] { background:var(--accent); color:var(--ui-moment-page) }
.pill:disabled { opacity:.4; cursor:default }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
