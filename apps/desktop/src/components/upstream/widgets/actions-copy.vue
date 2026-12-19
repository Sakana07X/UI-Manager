<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const done = ref(false)
const manual = ref(false)
let request = 0
let timer:number
onBeforeUnmount(() => { request++; clearTimeout(timer) })

async function copy() {
  const token = ++request
  clearTimeout(timer)
  manual.value = false
  try {
    await navigator.clipboard.writeText('UI Manager')
    if (token!==request) return
    done.value = true
    timer = window.setTimeout(() => { done.value = false },1600)
  } catch {
    if (token!==request) return
    done.value = false
    manual.value = true
  }
}
</script>

<template>
  <div class="playable moments" data-demo="actions-copy" :data-static="props.config.blocked" :style="props.config.variables">
    <button type="button" class="pill copy" :data-copied="done" :data-done="done" @click="copy" aria-live="polite">
      <span class="copy-icon" aria-hidden="true"><svg class="clip" viewBox="0 0 20 20"><rect x="6.5" y="6.5" width="10" height="10" rx="2.5"/><path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5"/></svg><svg class="check" viewBox="0 0 20 20"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg></span>
      <span class="swap"><span :aria-hidden="done">{{ text('复制','Copy') }}</span><span :aria-hidden="!done">{{ text('已复制','Copied') }}</span></span>
    </button>
    <code v-if="manual" tabindex="0" role="status">{{ text('请手动复制','Copy manually') }} · UI Manager</code>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.copy[data-done=true] { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 40%, transparent); }
.copy-icon { display: grid; }
.copy-icon svg { grid-area: 1 / 1; transition: scale calc(var(--time) * 0.7) var(--curve), opacity calc(var(--time) * 0.4); }
.copy-icon .check { stroke-width: 2.2; stroke-dasharray: 16; stroke-dashoffset: 16; transition: stroke-dashoffset calc(var(--time) * 0.7) var(--curve) calc(var(--time) * 0.2); }
.copy[data-done=true] .copy-icon .clip { scale: .4; opacity: 0; }
.copy[data-done=true] .copy-icon .check { stroke-dashoffset: 0; }
code { user-select:text; font-size:12px }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
