<script setup lang="ts">
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
</script>

<template>
  <div class="playable" data-demo="tame-sloth" :data-static="props.config.blocked" :style="props.config.variables">
    <input type="text" autocomplete="off" aria-label="Username" class="input" placeholder="Username">
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-tame-sloth-placeholder:#494949;
  --ui-tame-sloth-ink:#18181b;
  --ui-tame-sloth-inset:#ccc;
  --ui-tame-sloth-shadow:rgba(0,0,0,0.3);
  --ui-tame-sloth-raised:#969696;
}
.input {
  border: none;
  color: var(--ui-tame-sloth-ink); width: min(200px, 80%);
  border-radius: 15px;
  padding: 1em;
  background-color: var(--ui-tame-sloth-inset);
  box-shadow: inset 2px 5px 10px var(--ui-tame-sloth-shadow);
  transition: var(--time) var(--curve);
}
.input::placeholder { color: var(--ui-tame-sloth-placeholder); opacity: 1 }
.input:focus {
  background-color: white;
  transform: scale(calc(1 + .05 * var(--gain)));
  box-shadow: 13px 13px 100px var(--ui-tame-sloth-raised),
             -13px -13px 100px white;
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
