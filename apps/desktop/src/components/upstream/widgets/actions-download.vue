<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const state = ref<'idle'|'loading'|'done'>('idle')
const label = computed(() => ({
  idle:text('下载','Download'), loading:text('下载中，点击取消','Downloading, tap to cancel'),
  done:text('下载完成','Download complete'),
})[state.value])
let timer:number
onBeforeUnmount(() => clearTimeout(timer))
function reset() {
  clearTimeout(timer)
  state.value = 'idle'
}
function finish() {
  clearTimeout(timer)
  state.value = 'done'
  timer = window.setTimeout(reset,1700)
}
function start() {
  if (state.value==='done') return
  if (state.value==='loading') return reset()
  if (props.config.blocked) return finish()
  state.value = 'loading'
  timer = window.setTimeout(finish,props.config.duration * 3.4)
}
watch(() => props.config.blocked,blocked => {
  if (blocked && state.value==='loading') finish()
})
</script>

<template>
  <div class="playable moments" data-demo="actions-download" :data-static="props.config.blocked" :style="props.config.variables">
    <button type="button" class="pill dl" :data-state="state" :data-done="state==='done'" @click="start"
      :aria-label="label" :title="label" :aria-disabled="state==='done'" aria-live="polite">
      <span class="dl-label"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10m0 0-4-4m4 4 4-4M4 16.5h12"/></svg>{{ text('下载','Download') }}</span>
      <svg class="dl-ring" viewBox="0 0 32 32" aria-hidden="true"><circle class="track" cx="16" cy="16" r="13"/><circle class="bar" cx="16" cy="16" r="13"/></svg>
      <svg class="dl-check" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.dl { position: relative; width: 124px; padding: 0; overflow: hidden; transition: width calc(var(--time) * 0.9) var(--curve), scale calc(var(--time) * 0.6) var(--curve), color calc(var(--time) * 0.6), background calc(var(--time) * 0.6); }
.dl[data-state="loading"], .dl[data-state="done"] { width: 46px; }
.dl-label { display: inline-flex; align-items: center; gap: 8px; transition: opacity calc(var(--time) * 0.4); white-space: nowrap; }
.dl:not([data-state="idle"]) .dl-label { opacity: 0; }
.dl-ring, .dl-check { position: absolute; inset: 0; margin: auto; opacity: 0; transition: opacity calc(var(--time) * 0.5) calc(var(--time) * 0.3); }
.dl .dl-ring { width: 32px; height: 32px; rotate: -90deg; }
.dl-ring circle { fill: none; stroke-width: 3; }
.dl-ring .track { stroke: var(--rail); }
.dl-ring .bar { stroke: var(--accent); stroke-linecap: round; stroke-dasharray: 81.7; stroke-dashoffset: 81.7; }
.dl[data-state="loading"] .dl-ring { opacity: 1; }
.dl .dl-check { width: 20px; height: 20px; stroke-width: 2.4; stroke-dasharray: 18; stroke-dashoffset: 18; transition: opacity calc(var(--time) * 0.4), stroke-dashoffset calc(var(--time) * 0.7) var(--curve) calc(var(--time) * 0.2); }
.dl[data-state="done"] { background: var(--ok); border-color: var(--ok); color: var(--ui-moment-page); }
.dl[data-state="done"] .dl-check { opacity: 1; stroke-dashoffset: 0; }
.dl[data-state=loading] .bar { animation:progress calc(var(--time) * 3.4) var(--curve) forwards }
@keyframes progress { 30% { stroke-dashoffset:56 } 70% { stroke-dashoffset:16 } to { stroke-dashoffset:0 } }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
