<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const step = ref(2)
</script>

<template>
  <div class="playable moments" data-demo="gestures-step" :data-static="props.config.blocked" :style="props.config.variables">
    <div class="steps">
      <div class="steps-track" role="progressbar" :aria-label="text('进度','Progress')" aria-valuemin="1" aria-valuemax="4"
        :aria-valuenow="step" :aria-valuetext="text('第 '+step+' 步，共 4 步','Step '+step+' of 4')" :style="{'--f':(step-1)/3}">
        <span class="steps-line"></span>
        <i v-for="i in 4" :key="i" :data-on="i<=step" :data-current="i===step" />
      </div>
      <div class="steps-nav">
        <button type="button" :disabled="step===1" :aria-label="text('上一步','Previous step')" @click="step--">
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5"/></svg>
        </button>
        <button type="button" :disabled="step===4" :aria-label="text('下一步','Next step')" @click="step++">
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5"/></svg>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.steps { display: grid; justify-items: center; gap: 16px; }
.steps-track { position: relative; display: flex; justify-content: space-between; width: 190px; }
.steps-track::before, .steps-line { position: absolute; top: 50%; left: 8px; right: 8px; height: 2px; margin-top: -1px; content: ''; background: var(--rail); }
.steps-line { right: auto; width: calc((100% - 16px) * var(--f)); background: var(--ui-moment-ink); transition: width calc(var(--time) * 1) var(--curve); }
.steps-track i { position: relative; width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--rail); background: var(--ui-moment-surface); transition: border-color calc(var(--time) * 0.6), background calc(var(--time) * 0.6); }
.steps-track i[data-on=true] { border-color: var(--ui-moment-ink); background: var(--ui-moment-ink); }
.steps-track i[data-current=true] { animation: step-pop calc(var(--time) * 0.9) var(--curve); }
@keyframes step-pop { 50% { scale: calc(1 + .35 * var(--gain)); } }
.steps-nav { display: flex; gap: 8px; }
.steps-nav button { display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 1px solid var(--line); border-radius: 50%; background: var(--ui-moment-raised); }
.steps-nav button:disabled { opacity: .35; cursor: default; }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
