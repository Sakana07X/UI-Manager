<script setup lang="ts">
import { ref, nextTick } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const trigger = ref<HTMLButtonElement>()
const actions = ref<HTMLElement>()
const open = ref(false)
const items = [
  ['喜欢','Like','M10 16.5s-6-3.7-6-8.2A3.4 3.4 0 0 1 10 6a3.4 3.4 0 0 1 6 2.3c0 4.5-6 8.2-6 8.2Z'],
  ['收藏','Save','M5.5 3.5h9v13l-4.5-3-4.5 3z'],
  ['分享','Share','M10 12.5V3.5m0 0-3.5 3.5M10 3.5l3.5 3.5M4.5 10.5v5h11v-5'],
  ['删除','Delete','M4.5 6h11M8 6V4h4v2M6 6l.7 10h6.6L14 6'],
] as const
function arc(i:number) {
  const angle = (200+i*46.7)*Math.PI/180
  const radius = 'calc(66px + var(--shift) * 2)'
  return { '--n':i, '--dx':'calc('+radius+' * '+Math.cos(angle)+')', '--dy':'calc('+radius+' * '+Math.sin(angle)+' + 20px)' }
}
async function toggle() {
  open.value = !open.value
  await nextTick()
  const target = open.value ? actions.value?.querySelector('button') : trigger.value
  target?.focus({preventScroll:true})
}
function escape(event:KeyboardEvent) {
  if (!open.value) return
  event.preventDefault()
  event.stopPropagation()
  toggle()
}
</script>

<template>
  <div class="playable moments" data-demo="gestures-radial" :data-static="props.config.blocked" :style="props.config.variables">
    <div class="radial" @keydown.esc="escape">
      <button ref="trigger" type="button" class="radial-main" :aria-expanded="open" :aria-label="text('快捷操作','Quick actions')" @click="toggle()">
        <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>
      </button>
      <div ref="actions" class="radial-items" role="group" :aria-label="text('操作','Actions')" :inert="!open" :data-open="open">
        <button v-for="([zh,en,path],i) in items" :key="en" type="button" :style="arc(i)" :aria-label="text(zh,en)" @click="toggle()">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path :d="path"/></svg>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.radial { position: relative; display: grid; place-items: center; width: 180px; height: 130px; }
.radial-main { position: absolute; bottom: 18px; display: grid; place-items: center; width: 52px; height: 52px; padding: 0; border: 0; border-radius: 50%; background: var(--accent); color: var(--on-accent); z-index: 1; }
.radial-main svg { width: 22px; height: 22px; transition: rotate calc(var(--time) * 0.8) var(--curve); }
.radial-main[aria-expanded="true"] svg { rotate: 45deg; }
.radial-items button { position: absolute; bottom: 24px; left: calc(50% - 20px); display: grid; place-items: center; width: 40px; height: 40px; padding: 0; border: 1px solid var(--line); border-radius: 50%; background: var(--ui-moment-raised); box-shadow: var(--ui-moment-shadow); transform: translate(0, 0) scale(.2); opacity: 0; transition: transform calc(var(--time) * 0.9) var(--curve) calc((3 - var(--n)) * var(--time) * .06), opacity calc(var(--time) * 0.4); }
.radial-items[data-open=true] button { transform: translate(var(--dx), var(--dy)) scale(1); opacity: 1; transition-delay: calc(var(--n) * var(--time) * .09); }
.radial-items button:hover, .radial-items button:focus-visible { background: var(--ui-moment-surface); }
.radial-items svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linejoin: round; stroke-linecap: round; }
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
