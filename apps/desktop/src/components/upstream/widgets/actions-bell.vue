<script setup lang="ts">
import { ref } from 'vue'
import type { Config } from './registry'
const props = defineProps<{ config:Config }>()
const text = (zh:string,en:string) => props.config.english ? en : zh
const on = ref(true)
const touched = ref(false)
</script>

<template>
  <div class="playable moments" data-demo="actions-bell" :data-static="props.config.blocked" :style="props.config.variables">
    <div class="bell-wrap">
      <button type="button" class="bell" :aria-pressed="on" :aria-label="text('通知','Notifications')" @click="on=!on; touched=true">
        <svg :class="{ ring:touched && on }" viewBox="0 0 24 24" aria-hidden="true"><g class="body"><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15l1.5-2Z"/><path d="M12 3v2"/></g><path class="clapper" d="M10 20.5a2 2 0 0 0 4 0"/><path class="slash" d="M4 4l16 16"/></svg>
        <span class="bell-badge" aria-hidden="true">3</span>
      </button>
      <span class="bell-state" role="status">{{ on?text('通知已开启','Notifications on'):text('通知已关闭','Notifications off') }}</span>
    </div>
  </div>
</template>

<style scoped src="./index.css"></style>
<style scoped>
.bell-wrap { display: grid; justify-items: center; gap: 10px; }
.bell { position: relative; display: grid; place-items: center; width: 58px; height: 58px; padding: 0; border: 1px solid var(--line); border-radius: 18px; background: var(--ui-moment-raised); box-shadow: var(--ui-moment-shadow); color: var(--ui-moment-muted); transition: color calc(var(--time) * 0.6), scale calc(var(--time) * 0.6) var(--curve); }
.bell:active { scale: .93; }
.bell[aria-pressed="true"] { color: var(--accent); }
.bell svg { width: 26px; height: 26px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; overflow: visible; }
.bell .body, .bell .clapper { transform-box: view-box; transform-origin: 12px 3px; }
.bell .slash { stroke-dasharray: 26; stroke-dashoffset: 26; transition: stroke-dashoffset calc(var(--time) * 0.7) var(--curve); }
.bell[aria-pressed="false"] .slash { stroke-dashoffset: 0; }
.bell-badge { position: absolute; top: -6px; right: -6px; display: grid; place-items: center; min-width: 20px; height: 20px; padding: 0 5px; border: 2px solid var(--ui-moment-surface); border-radius: 10px; background: var(--ui-moment-ink); color: var(--ui-moment-page); font-size: 11px; font-weight: 700; transition: scale calc(var(--time) * 0.7) var(--curve); }
.bell[aria-pressed="false"] .bell-badge { scale: 0; }
.bell-state { margin: 0; font-size: 12px; color: var(--ui-moment-muted); }
.ring .body, .ring .clapper { animation:swing calc(var(--time) * 1.52) var(--curve) }
.ring .clapper { --gain-inner:-1.4; --sway:.08px; animation-delay:calc(var(--time) * .08) }
@keyframes swing {
  0%,100% { rotate:0deg }
  16.67% { rotate:calc(18deg * var(--gain) * var(--gain-inner,1)); translate:calc(18 * var(--gain) * var(--sway,0px)) }
  33.33% { rotate:calc(-15deg * var(--gain) * var(--gain-inner,1)); translate:calc(-15 * var(--gain) * var(--sway,0px)) }
  50% { rotate:calc(11deg * var(--gain) * var(--gain-inner,1)); translate:calc(11 * var(--gain) * var(--sway,0px)) }
  66.67% { rotate:calc(-7deg * var(--gain) * var(--gain-inner,1)); translate:calc(-7 * var(--gain) * var(--sway,0px)) }
  83.33% { rotate:calc(3deg * var(--gain) * var(--gain-inner,1)); translate:calc(3 * var(--gain) * var(--sway,0px)) }
}
@media (prefers-reduced-motion:reduce) {
  *, *::before, *::after { transition:none !important; animation:none !important }
}
</style>
