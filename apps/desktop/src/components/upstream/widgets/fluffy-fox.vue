<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const active = ref(false)
</script>

<template>
  <div class="playable" data-demo="fluffy-fox" :data-static="props.config.blocked" :style="props.config.variables">
    <button type="button" class="loader" aria-label="Pause loader" :aria-pressed="active" @click="active=!active">
      <span class="blocks">
        <span class="block"></span>
        <span class="block"></span>
        <span class="block"></span>
        <span class="block"></span>
      </span>
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-fluffy-fox-blue:#2b83e2;
}
.blocks {
  border: 2px solid var(--ui-fluffy-fox-blue);
  width: 158px;
  padding: 4px;
  border-radius: 8px;
  gap: 4px;
  display: flex;
  flex-wrap: wrap;
}
.blocks .block {
  display: flex;
  flex: 1;
  border-radius: 4px;
  background: var(--ui-fluffy-fox-blue);
  width: 75px;
  height: 75px;
  animation: blockLoading calc(var(--time) * 2) var(--curve) infinite;
}
.blocks .block:nth-child(1) {
  animation-delay: 0ms;
}
.blocks .block:nth-child(2) {
  animation-delay: calc(var(--time) * 0.4);
}
.blocks .block:nth-child(3) {
  animation-delay: calc(var(--time) * 0.8);
}
.blocks .block:nth-child(4) {
  animation-delay: calc(var(--time) * 1.2);
}
@keyframes blockLoading {
  0%,
  100% {
    flex: 1;
  }
  50% {
    flex: calc(1 + 3 * var(--gain));
  }
}
.loader { display:grid; place-items:center; width:170px; height:170px; border:0; padding:0; background:none }
.loader[aria-pressed=true] .block { animation-play-state:paused }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
