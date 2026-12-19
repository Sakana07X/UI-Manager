<script setup lang="ts">
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
</script>

<template>
  <div class="playable" data-demo="face-switch" :data-static="props.config.blocked" :style="props.config.variables">
    <label class="switch">
      <input role="switch" aria-label="Flip" type="checkbox">
      <span class="slider"></span>
      <span class="slider-card">
        <span class="slider-card-face slider-card-front"></span>
        <span class="slider-card-face slider-card-back"></span>
      </span>
    </label>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-face-switch-off:#f5aeae;
  --ui-face-switch-front:#DC3535;
  --ui-face-switch-back:#379237;
  --ui-face-switch-on:#9ed99c;
}
.switch {
  --circle-dim: 1.4em;
  font-size: 17px;
  position: relative;
  display: inline-block;
  width: 3.5em;
  height: 2em;
}

.slider {
  position: absolute;
  cursor: pointer;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: var(--ui-face-switch-off);
  transition: var(--time) var(--curve);
  border-radius: 30px;
}
.slider-card {
  position: absolute;
  content: "";
  height: var(--circle-dim);
  width: var(--circle-dim);
  border-radius: 20px;
  left: 0.3em;
  bottom: 0.3em;
  transition: var(--time) var(--curve);
  pointer-events: none;
}
.slider-card-face {
  position: absolute;
  inset: 0;
  backface-visibility: hidden;
  perspective: 1000px;
  border-radius: 50%;
  transition: var(--time) var(--curve) transform;
}
.slider-card-front {
  background-color: var(--ui-face-switch-front);
}
.slider-card-back {
  background-color: var(--ui-face-switch-back);
  transform: rotateY(180deg);
}
input:checked ~ .slider-card .slider-card-back {
  transform: rotateY(0);
}
input:checked ~ .slider-card .slider-card-front {
  transform: rotateY(-180deg);
}
input:checked ~ .slider-card {
  transform: translateX(calc(1.5em + var(--shift)));
}
input:checked ~ .slider {
  background-color: var(--ui-face-switch-on);
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
