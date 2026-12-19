<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const active = ref(false)
</script>

<template>
  <div class="playable" data-demo="big-baboon" :data-static="props.config.blocked" :style="props.config.variables">
    <button type="button" :aria-pressed="active" @click="active=!active">Squeeze me</button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-big-baboon-blue:#016DD9;
  --ui-big-baboon-label:light-dark(#015fbf,#66b3ff);
}
button {
 height: 2.8em;
 width: 9em;
 background: transparent;
 border: 2px solid var(--ui-big-baboon-blue);
 outline: none;
 color: var(--ui-big-baboon-label);
 font-size: 17px;
}
button:is(:hover,:focus-visible,[aria-pressed=true]) {
 background: var(--ui-big-baboon-blue);
 color: white;
 animation: squeeze3124 calc(var(--time) * 1.5) var(--curve) both;
}
@keyframes squeeze3124 {
 0% {
  transform: scale3d(1, 1, 1);
 }
 30% {
  transform: scale3d(calc(1 + 0.25 * var(--gain)), calc(1 + -0.25 * var(--gain)), 1);
 }
 40% {
  transform: scale3d(calc(1 + -0.25 * var(--gain)), calc(1 + 0.25 * var(--gain)), 1);
 }
 50% {
  transform: scale3d(calc(1 + 0.15 * var(--gain)), calc(1 + -0.15 * var(--gain)), 1);
 }
 65% {
  transform: scale3d(calc(1 + -0.05 * var(--gain)), calc(1 + 0.05 * var(--gain)), 1);
 }
 75% {
  transform: scale3d(calc(1 + 0.05 * var(--gain)), calc(1 + -0.05 * var(--gain)), 1);
 }
 100% {
  transform: scale3d(1, 1, 1);
 }
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
