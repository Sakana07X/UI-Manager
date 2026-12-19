<script setup lang="ts">
import { ref, computed, useId, onBeforeUnmount } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const digits = ref(['','','',''])
const group = ref<HTMLElement>()
const hint = useId()
const state = ref<'idle'|'ok'|'error'>('idle')
const message = computed(() => ({
  idle:text('试试 2468','Try 2468'), ok:text('验证通过','Verified'), error:text('验证码有误，请重试 2468','Wrong code, try 2468'),
})[state.value])
let timer:number
onBeforeUnmount(() => clearTimeout(timer))
function focus(i:number) {
  const box = group.value?.querySelectorAll('input')[i]
  box?.focus()
  box?.select()
}
function input(i:number,box:HTMLInputElement) {
  const value = box.value
  box.value = ''
  fill(i,value)
}
function fill(i:number,value:string) {
  clearTimeout(timer)
  state.value = 'idle'
  const numbers = value.replace(/\D/g,'').slice(0,4-i)
  digits.value[i] = ''
  if (!numbers) return
  digits.value.splice(i,numbers.length,...numbers)
  focus(Math.min(3,i+numbers.length))
  if (digits.value.includes('')) return
  const ok = digits.value.join('')==='2468'
  state.value = ok?'ok':'error'
  timer = window.setTimeout(() => {
    digits.value.fill('')
    state.value = 'idle'
    if (group.value?.contains(document.activeElement)) focus(0)
  },ok?1800:Math.max(900,props.config.duration))
}
</script>

<template>
  <div class="playable moments" data-demo="actions-hint" :data-static="props.config.blocked" :style="props.config.variables">
    <div class="code" :data-state="state">
      <div class="code-boxes" role="group" ref="group" :aria-label="text('验证演示','Verification demo')" :aria-describedby="hint">
        <input v-for="(digit,i) in digits" :key="'digit-'+i" :value="digit" inputmode="numeric" autocomplete="off"
          :aria-label="text('第 '+(i+1)+' 位','Digit '+(i+1))" :aria-invalid="state==='error'"
          :style="{ '--index':i }" @paste.prevent="fill(i,$event.clipboardData?.getData('text') ?? '')"
          @input="input(i,$event.target as HTMLInputElement)" @keydown.left.prevent="focus(i-1)"
          @keydown.right.prevent="focus(i+1)" @keydown.backspace="!digit && focus(i-1)">
      </div>
      <span :id="hint" class="code-hint" role="status">{{ message }}</span>
    </div>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.code { display: grid; justify-items: center; gap: 10px; }
.code-boxes { display: flex; gap: 8px; }
.code-boxes input { width: 42px; height: 50px; padding: 0; border: 1.5px solid var(--line); border-radius: 12px; background: var(--ui-moment-raised); text-align: center; font-size: 22px; font-weight: 650; caret-color: var(--accent); outline: 0; transition: border-color calc(var(--time) * 0.4), background calc(var(--time) * 0.6), color calc(var(--time) * 0.6), box-shadow calc(var(--time) * 0.4); }
.code-boxes input:focus { border-color: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft); }
.code[data-state="error"] input { border-color: var(--warn); color: var(--warn); }
.code[data-state="ok"] input { border-color: var(--ok); background: color-mix(in srgb, var(--ok) 14%, var(--ui-moment-raised)); color: var(--ok); }
.code-hint { margin: 0; font-size: 12px; color: var(--ui-moment-muted); }
.code[data-state="error"] .code-hint { color: var(--warn); }
.code[data-state="ok"] .code-hint { color: var(--ok); }
.code[data-state=error] input { border-style:dashed }
.code[data-state=error] .code-boxes { animation:shake var(--time) var(--curve) }
.code[data-state=ok] input { animation:verified calc(var(--time) * .76) var(--curve) calc(var(--index) * var(--time) / 7) }
@keyframes verified { 50% { scale:calc(1 + var(--gain) * .12) } }
@keyframes shake {
  20% { translate:calc(-9px * var(--gain)) }
  40% { translate:calc(8px * var(--gain)) }
  60% { translate:calc(-6px * var(--gain)) }
  80% { translate:calc(4px * var(--gain)) }
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
