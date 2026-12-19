<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const active = ref(false)
</script>

<template>
  <div class="playable" data-demo="brave-emu" :data-static="props.config.blocked" :style="props.config.variables">
    <button class="card" type="button" :aria-pressed="active" @click="active=!active">
      <span class="card__image"></span>
      <span class="card__content">
        <span class="title">Title card</span>
        <span>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Vestibulum blandit vitae orci quis dignissim.</span>
      </span>
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.playable {
  --ui-brave-emu-surface:#ffd166;
  --ui-brave-emu-ink:#073b4c;
  --ui-brave-emu-price:#ef476f;
  --ui-brave-emu-mint:#06d6a0;
  --ui-brave-emu-sea:#118ab2;
}
.card {
  width: 300px;
  height: 350px;
  background: var(--ui-brave-emu-surface);
  color: var(--ui-brave-emu-ink);
  font-weight: 600;
  padding: 15px;
  display: flex;
  flex-direction: column;
  border: 0; text-align: left; font-size: 16px;
  position: relative;
  transition: all var(--time) var(--curve);
}
.card::before {
  content: "32,99$";
  position: absolute;
  width: 75px;
  height: 75px;
  top: 35%;
  right: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background-color: var(--ui-brave-emu-price);
  color: aliceblue;
  font-weight: 800;
  transition: all var(--time) var(--curve);
}
.card__image {
  width: initial;
  height: 150px;
  background: linear-gradient(163deg, var(--ui-brave-emu-mint) 18%, var(--ui-brave-emu-sea) 79%);
  transition: all var(--time) var(--curve);
}
.title {
  font-weight: 800;
  font-size: 1.4em;
}
.card__content {
  display: flex;
  flex-direction: column;
  justify-content: center;
  flex-grow: 1;
  gap: 10px;
}
.card:is(:hover,:focus-visible,[aria-pressed=true]) {
  border-top-left-radius: 35px;
  box-shadow: 5px 5px 0px 0px var(--ui-brave-emu-mint), 10px 10px 0px 0px var(--ui-brave-emu-sea), 15px 15px 0px 0px var(--ui-brave-emu-mint);
}
.card:is(:hover,:focus-visible,[aria-pressed=true]) .card__image {
  border-top-left-radius: 25px;
}
.card:is(:hover,:focus-visible,[aria-pressed=true])::before {
  transform: scale(calc(1 + .3 * var(--gain))) rotate(calc(-30deg * var(--gain)));
}
.playable { container-type:inline-size }
@container (width < 340px) { .card { zoom:.65 } }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
