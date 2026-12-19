<script setup lang="ts">
import { ref, watch, onBeforeUnmount, onMounted } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const pitch = 46
const col = ref(1), row = ref(1)
const x = ref(pitch), y = ref(pitch)
const held = ref(false)
let frame = 0, dx = 0, dy = 0, scale = 1
let samples:PointerEvent[] = []
let dragged = false
const clamp = (v:number,min:number,max:number) => Math.max(min,Math.min(max,v))
function rubberBand(v:number) {
  const edge = clamp(v,0,2*pitch)
  const excess = (v-edge)*.35
  return edge + excess/(1+Math.abs(excess)/12)
}
function settle() {
  cancelAnimationFrame(frame)
  x.value = col.value*pitch
  y.value = row.value*pitch
}
function place(c:number,r:number,vx=0,vy=0) {
  cancelAnimationFrame(frame)
  col.value = clamp(c,0,2)
  row.value = clamp(r,0,2)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  if (props.config.blocked || reduced.matches) return settle()
  const start = performance.now()
  const fromX = x.value, fromY = y.value
  function tick(now:number) {
    const progress = Math.max(0,now-start)/props.config.duration
    if (props.config.blocked || reduced.matches || progress>=1) return settle()
    const time = progress*.48
    const damping = props.config.easing==='linear'?22:props.config.easing==='ease-out'?18:15
    const decay = Math.exp(-damping*time)
    const cos = Math.cos(13*time), sin = Math.sin(13*time)
    function spring(from:number,to:number,speed:number) {
      const d = from-to
      const v = clamp(speed*.25*props.config.amount/12,-1100,1100)
      return to + decay*(d*cos + (v+damping*d)/13*sin)
    }
    x.value = spring(fromX,col.value*pitch,vx)
    y.value = spring(fromY,row.value*pitch,vy)
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}
function down(event:PointerEvent) {
  if (held.value || !event.isPrimary || event.button!==0 || event.ctrlKey) return
  const button = event.currentTarget as HTMLButtonElement
  if (event.isTrusted) button.setPointerCapture(event.pointerId)
  cancelAnimationFrame(frame)
  scale = button.parentElement!.getBoundingClientRect().width/button.parentElement!.offsetWidth || 1
  dx = event.clientX/scale-x.value
  dy = event.clientY/scale-y.value
  samples = [event]
  held.value = true
  dragged = false
}
function move(event:PointerEvent) {
  if (!held.value || event.pointerId!==samples[0]?.pointerId) return
  if (event.pointerType==='mouse' && !(event.buttons&1)) return cancel()
  samples.push(event)
  while (samples.length>2 && event.timeStamp-samples[1]!.timeStamp>=100) samples.shift()
  x.value = rubberBand(event.clientX/scale-dx)
  y.value = rubberBand(event.clientY/scale-dy)
  dragged = true
}
function end(event:PointerEvent) {
  if (!held.value || event.pointerId!==samples[0]?.pointerId) return
  held.value = false
  const first = samples[0]!, last = samples.at(-1)!
  const weight = Math.max(0,1-(event.timeStamp-last.timeStamp)/100)
  const seconds = Math.max(.008,(last.timeStamp-first.timeStamp)/1000)
  const vx = (last.clientX-first.clientX)*weight/seconds/scale
  const vy = (last.clientY-first.clientY)*weight/seconds/scale
  const cell = (v:number,speed:number) => Math.round((v+clamp(speed*.06*props.config.amount/12,-pitch,pitch))/pitch)
  place(cell(x.value,vx),cell(y.value,vy),vx,vy)
}
function reset(event:MouseEvent) {
  if (!event.detail || !dragged) place(1,1)
}
function key(event:KeyboardEvent) {
  const moves:Record<string,[number,number]> = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] }
  const move = moves[event.key]
  if (!move) return
  event.preventDefault()
  place(col.value+move[0],row.value+move[1])
}
function cancel() {
  if (!held.value) return
  held.value = false
  place(col.value,row.value)
}
watch(() => props.config.blocked,blocked => { if (blocked && !held.value) settle() })
onMounted(() => window.addEventListener('blur',cancel))
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  window.removeEventListener('blur',cancel)
})
</script>

<template>
  <div class="playable moments" data-demo="interaction-release" :data-static="props.config.blocked" :style="props.config.variables">
    <div class="snap" :data-drag="held">
      <i v-for="n in 9" :key="n" aria-hidden="true" />
      <button type="button" class="snap-tile" :data-held="held" :style="{'--tx':x+'px','--ty':y+'px'}"
        :aria-label="text('拖动或用方向键移动，点击复位','Drag or use arrow keys, click to reset')"
        @pointerdown="down" @pointermove="move" @pointerup="end" @pointercancel="cancel" @lostpointercapture="cancel"
        @keydown="key" @click="reset" @blur="cancel" />
      <span role="status" class="status">{{ text('行 '+(row+1)+'，列 '+(col+1),'Row '+(row+1)+', column '+(col+1)) }}</span>
    </div>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.snap { position: relative; display: grid; grid-template-columns: repeat(3, 40px); gap: 6px; padding: 6px; border-radius: 14px; background: var(--rail); outline-offset: 4px; }
.snap i { height: 40px; border-radius: 9px; border: 1.5px dashed color-mix(in srgb, var(--ui-moment-ink) 18%, transparent); }
.snap-tile { position: absolute; top: 6px; left: 6px; width: 40px; height: 40px; border-radius: 9px; background: var(--accent); box-shadow: var(--ui-moment-shadow); transform: translate(var(--tx), var(--ty)); transition: scale calc(var(--time) * .27) var(--curve); cursor: grab; touch-action: none; }
.snap[data-drag=true] .snap-tile { transition: scale calc(var(--time) * .1) var(--curve); scale: .96; cursor: grabbing; }
.snap-tile { border:0; padding:0 }
.status { position:absolute; clip-path:inset(50%); width:1px; height:1px }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
