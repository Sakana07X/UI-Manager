<script setup lang="ts">
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
</script>

<template>
  <div class="playable" data-demo="white-parrot" :data-static="props.config.blocked" :style="props.config.variables">
    <label class="container">
      <input aria-label="Select" type="checkbox" checked>
      <span class="checkmark"></span>
    </label>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-white-parrot-off:#ccc;
  --ui-white-parrot-shadow:#c7bbb8;
  --ui-white-parrot-checked:#f34b21;
  --ui-white-parrot-tick:rgb(233, 222, 222);
}
.container {
 display: block;
 position: relative;
 cursor: pointer;
 font-size: 20px;
 user-select: none;
}
.checkmark {
 display: block;
 position: relative;
 top: 0;
 left: 0;
 height: 1.3em;
 width: 1.3em;
 background-color: var(--ui-white-parrot-off);
 transition: background-color var(--time) var(--curve), box-shadow var(--time) var(--curve);
 border-bottom-left-radius: 15px;
 border-top-right-radius: 15px;
 box-shadow: 0px 0px calc(17px * var(--gain)) var(--ui-white-parrot-shadow);
}
.container input:checked ~ .checkmark {
 background-color: var(--ui-white-parrot-checked);
 box-shadow: 0px 0px calc(17px * var(--gain)) var(--ui-white-parrot-checked);
}
.checkmark:after {
 content: "";
 position: absolute;
 display: none;
}
.container input:checked ~ .checkmark:after {
 display: block;
}
.container .checkmark:after {
 box-sizing: content-box;
 left: 0.45em;
 top: 0.25em;
 width: 0.25em;
 height: 0.5em;
 border: solid var(--ui-white-parrot-tick);
 border-width: 0 0.15em 0.15em 0;
 transform: rotate(45deg);
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
