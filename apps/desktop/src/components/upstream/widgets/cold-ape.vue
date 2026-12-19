<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const active = ref(false)
</script>

<template>
  <div class="playable" data-demo="cold-ape" :data-static="props.config.blocked" :style="props.config.variables">
    <button type="button" class="loader" aria-label="Pause loader" :aria-pressed="active" @click="active=!active">
      <span class="spinner"></span>
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.spinner {
  position: relative;
  width: 35.2px;
  height: 35.2px;
}
.spinner::before,
.spinner::after {
  content: '';
  width: 100%;
  height: 100%;
  display: block;
  animation: spinner-b4c8mmhg var(--time) backwards, spinner-49opz7hg calc(var(--time) * 2.5) var(--time) infinite var(--curve);
  border: 8.8px solid currentColor;
  border-radius: 50%;
  box-shadow: 0 calc(-42.8px - 10px * var(--gain)) 0 -8.8px currentColor;
  position: absolute; inset: 0;
}
.spinner::after {
  animation-delay: 0s, calc(var(--time) * 2.5);
}
@keyframes spinner-b4c8mmhg {
  from {
    box-shadow: 0 0 0 -8.8px currentColor;
  }
}
@keyframes spinner-49opz7hg {
  to {
    transform: rotate(360deg);
  }
}
.loader { display:grid; place-items:center; width:170px; height:170px; border:0; padding:0; background:none }
.loader[aria-pressed=true] .spinner::before, .loader[aria-pressed=true] .spinner::after { animation-play-state:paused }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
