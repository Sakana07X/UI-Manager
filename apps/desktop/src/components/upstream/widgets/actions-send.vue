<script setup lang="ts">
import { ref, onBeforeUnmount, watch } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const busy = ref(false)
const sent = ref(false)
const returning = ref(false)
let timer:number
onBeforeUnmount(() => clearTimeout(timer))
function send() {
  if (busy.value) return
  clearTimeout(timer)
  returning.value = false
  sent.value = true
  busy.value = !props.config.blocked
  timer = window.setTimeout(() => {
    returning.value = busy.value
    sent.value = busy.value = false
  },Math.max(1600,props.config.duration * 20/7))
}
watch(() => props.config.blocked,blocked => {
  if (blocked) busy.value = returning.value = false
})
</script>

<template>
  <div class="playable moments" data-demo="actions-send" :data-static="props.config.blocked" :style="props.config.variables">
    <button type="button" class="pill send" :aria-disabled="busy" :data-done="sent" @click="send" aria-live="polite">
      <span class="send-plane" :class="{ returning }" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M17.5 2.5 9 11M17.5 2.5l-5 15-3.5-6.5L2.5 7.5l15-5Z"/></svg></span>
      <span class="swap"><span :aria-hidden="sent">{{ text('发送','Send') }}</span><span :aria-hidden="!sent">{{ text('已发送','Sent') }}</span></span>
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.send { min-width: 120px; background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.send-plane { display: grid; transition: width calc(var(--time) * 0.7) var(--curve), margin calc(var(--time) * 0.7) var(--curve); width: 18px; }
.send[data-done=true] .send-plane { width: 0; margin-right: -9px; opacity: 0; }
.send[data-done=true] { background: var(--ui-moment-raised); color: var(--accent); }
.send[aria-disabled=true] .send-plane { animation:fly var(--time) var(--curve) forwards }
.returning { animation:land calc(var(--time) * .86) cubic-bezier(.2,.8,.3,1.15) }
@keyframes fly {
  from { transform:none; opacity:1 }
  20% { transform:translate(-4px,3px) rotate(8deg); opacity:1 }
  to { transform:translate(calc(58px + var(--amount)), -46px) rotate(-14deg) scale(.5); opacity:0 }
}
@keyframes land { from { transform:translate(-60px,18px) rotate(10deg) scale(.6); opacity:0 } }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
