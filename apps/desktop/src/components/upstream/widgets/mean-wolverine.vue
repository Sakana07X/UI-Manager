<script setup lang="ts">
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
</script>

<template>
  <div class="playable" data-demo="mean-wolverine" :data-static="props.config.blocked" :style="props.config.variables">
    <div class="input-wrapper">
      <input class="input-box" type="text" aria-label="Message" autocomplete="off" placeholder="Enter your text">
      <span class="underline"></span>
    </div>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-mean-wolverine-placeholder:light-dark(#555,#ccc);
  --ui-mean-wolverine-rule:#ccc;
  --ui-mean-wolverine-text:light-dark(#006789,#51cef9);
  --ui-mean-wolverine-underline:#08AEEA;
}
.input-wrapper {
  position: relative;
  width: 200px;
  margin: 50px auto;
}
.input-box {
  font-size: 16px;
  padding: 10px 0;
  border: none;
  border-bottom: 2px solid var(--ui-mean-wolverine-rule);
  color: var(--ui-mean-wolverine-text);
  width: 100%;
  background-color: transparent;
  transition: border-color var(--time) var(--curve);
}
.underline {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
  height: calc(1px + var(--gain) * 1px);
  background-color: var(--ui-mean-wolverine-underline);
  transform: scaleX(0);
  transition: transform var(--time) var(--curve);
}
.input-box::placeholder { color: var(--ui-mean-wolverine-placeholder); opacity: 1 }
.input-box:focus {
  border-color: var(--ui-mean-wolverine-underline);
  outline: none;
}
.input-box:focus + .underline {
  transform: scaleX(1);
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
