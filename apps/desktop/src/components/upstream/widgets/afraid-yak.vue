<script setup lang="ts">
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
</script>

<template>
  <div class="playable" data-demo="afraid-yak" :data-static="props.config.blocked" :style="props.config.variables">
    <div class="wave-group">
      <input aria-label="Name" autocomplete="off" placeholder=" " type="text" class="input">
      <span class="bar"></span>
      <span aria-hidden="true" class="label">
        <span class="label-char" style="--index: 0">N</span>
        <span class="label-char" style="--index: 1">a</span>
        <span class="label-char" style="--index: 2">m</span>
        <span class="label-char" style="--index: 3">e</span>
      </span>
    </div>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-afraid-yak-rule:light-dark(#515151,#ccc);
  --ui-afraid-yak-label:light-dark(#595960,#c0c0c8);
  --ui-afraid-yak-accent:light-dark(#475896,#aabbff);
}
.wave-group {
  position: relative;
}
.wave-group .input {
  font-size: 16px;
  padding: 10px 10px 10px 5px;
  display: block;
  width: 200px;
  border: none;
  border-bottom: 1px solid var(--ui-afraid-yak-rule);
  background: transparent;
}
.wave-group .input:focus {
  outline: none;
}
.wave-group .label {
  color: var(--ui-afraid-yak-label);
  font-size: 18px;
  font-weight: normal;
  position: absolute;
  pointer-events: none;
  left: 5px;
  top: 10px;
  display: flex;
}
.wave-group .label-char {
  transition: var(--time) var(--curve) all;
  transition-delay: calc(var(--index) * var(--time) * .25);
}
.wave-group .input:focus ~ .label .label-char,
.wave-group .input:not(:placeholder-shown) ~ .label .label-char {
  transform: translateY(calc(-18px - var(--gain) * 2px));
  font-size: 14px;
  color: var(--ui-afraid-yak-accent);
}
.wave-group .bar {
  position: relative;
  display: block;
  width: 200px;
}
.wave-group .bar:before,.wave-group .bar:after {
  content: '';
  height: 2px;
  width: 0;
  bottom: 1px;
  position: absolute;
  background: var(--ui-afraid-yak-accent);
  transition: var(--time) var(--curve) all;
}
.wave-group .bar:before {
  left: 50%;
}
.wave-group .bar:after {
  right: 50%;
}
.wave-group .input:focus ~ .bar:before,
.wave-group .input:focus ~ .bar:after {
  width: 50%;
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
