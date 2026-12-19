<script setup lang="ts">
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
</script>

<template>
  <div class="playable" data-demo="warm-falcon" :data-static="props.config.blocked" :style="props.config.variables">
    <label class="switch">
      <input role="switch" aria-label="Switch" type="checkbox">
    </label>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-warm-falcon-off:#dedede;
  --ui-warm-falcon-thumb:#aaaaaa;
  --ui-warm-falcon-on:#1d9bf0;
  --ui-warm-falcon-rim:rgba(0, 0, 0, 0.05);
  --ui-warm-falcon-shadow:rgba(0, 0, 0, 0.3);
}
.switch {
  --sizeVar: 2em;
  position: relative;
  width: calc(var(--sizeVar) * 2);
  height: var(--sizeVar);
  background-color: var(--ui-warm-falcon-off);
  border-radius: var(--sizeVar);
  box-shadow: 0 0 0 1px var(--ui-warm-falcon-rim) inset;
  cursor: pointer;
  font-size:16px;
  transition: background-color var(--time) var(--curve);
}
.switch::after {
  content: "";
  position: absolute;
  inset: 0 auto auto 0;
  margin: calc(var(--sizeVar) / 10);
  height: calc(var(--sizeVar) - calc(var(--sizeVar) / 5));
  width: calc(var(--sizeVar) - calc(var(--sizeVar) / 5));
  background-color: var(--ui-warm-falcon-thumb);
  border-radius: var(--sizeVar);
  box-shadow: 0 0 0 1px var(--ui-warm-falcon-rim) inset, 0 2px 4px var(--ui-warm-falcon-shadow);
  transition: transform var(--time) var(--curve), background-color var(--time) var(--curve);
}
.switch:has(input:checked)::after {
  transform: translateX(calc(var(--sizeVar) + var(--shift)));
  background-color: white;
}
.switch:has(input:checked) {
  background-color: var(--ui-warm-falcon-on);
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
