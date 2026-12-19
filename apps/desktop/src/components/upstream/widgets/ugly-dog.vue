<script setup lang="ts">
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
</script>

<template>
  <div class="playable" data-demo="ugly-dog" :data-static="props.config.blocked" :style="props.config.variables">
    <label class="container">
      <input aria-label="Expand" type="checkbox" checked>
      <span class="line"></span>
      <span class="line line-indicator"></span>
    </label>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-ugly-dog-idle:rgba(216, 216, 216, 0.603);
  --ui-ugly-dog-hover:rgba(197, 197, 197, 0.527);
  --ui-ugly-dog-line:rgb(58, 58, 58);
}
.container {
  display: block;
  position: relative;
  cursor: pointer;
  font-size: 20px;
  user-select: none;
  width: 30px;
  height: 30px;
  border-radius: 3px;
  background: var(--ui-ugly-dog-idle);
}
.container:hover, .container:focus-within {
  background: var(--ui-ugly-dog-hover);
}
.line {
  width: calc(100% - 8px);
  height: 3px;
  left: 4px;
  background: var(--ui-ugly-dog-line);
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  transition: calc(var(--time) * 1.4) transform var(--curve), background var(--time) var(--curve);
}
.line-indicator {
  transform: translateY(-50%) rotate(90deg) scaleX(calc(.8 + .2 * var(--gain)));
}
.container input:checked ~ .line-indicator {
  transform: translateY(-50%);
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
