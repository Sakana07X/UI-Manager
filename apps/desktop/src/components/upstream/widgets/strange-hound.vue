<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const active = ref(false)
</script>

<template>
  <div class="playable" data-demo="strange-hound" :data-static="props.config.blocked" :style="props.config.variables">
    <button class="button" type="button" :aria-pressed="active" @click="active=!active">
      <span class="span">HOVER ME</span>
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-strange-hound-surface:#e8e8e8;
  --ui-strange-hound-border:#e2e2e2;
  --ui-strange-hound-shadow:#c5c5c5;
  --ui-strange-hound-blue:#03a9f4;
  --ui-strange-hound-pink:#f441a5;
  --ui-strange-hound-yellow:#ffeb3b;
  --ui-strange-hound-pressed:#cfcece;
  --ui-strange-hound-highlight:#fcfcfc;
}
.button {
  cursor: pointer;
  padding: 10px 20px;
  border-radius: 20px;
  background-color: var(--ui-strange-hound-surface);
  border: 1.6px solid var(--ui-strange-hound-border);
  box-shadow: 6px 6px 10px var(--ui-strange-hound-shadow), -6px -6px 12px white;
  transform: skewX(-5deg);
  position: relative;
  overflow: hidden;
}
.button::before {
  content: "";
  position: absolute;
  top: -4px;
  left: -4px;
  right: -4px;
  bottom: -4px;
  z-index: -1;
  background: linear-gradient(90deg, var(--ui-strange-hound-blue), var(--ui-strange-hound-pink), var(--ui-strange-hound-yellow), var(--ui-strange-hound-blue));
  background-size: 400%;
  border-radius: 30px;
  opacity: 0;
  transition: opacity var(--time) var(--curve), filter var(--time) var(--curve);
}
.button:is(:hover,:focus-visible,[aria-pressed=true])::before {
  filter: blur(calc(10px * var(--gain)));
  opacity: 1;
  animation: animateBorder calc(var(--time) * 16) linear infinite;
  border: 4px solid white;
}
@keyframes animateBorder {
  0% {
    background-position: 0%;
  }
  100% {
    background-position: 400%;
  }
}
.span {
  color: black;
  letter-spacing: 3px;
  font-size: 18px;
}
.button:active {
  box-shadow: 5px 5px 12px var(--ui-strange-hound-pressed), -4px -4px 12px var(--ui-strange-hound-highlight);
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
