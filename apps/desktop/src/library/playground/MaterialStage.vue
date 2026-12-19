<script setup lang="ts">
import { ref } from 'vue'

type Sample = { category:string; variant:string; english:boolean }
const props = defineProps<Sample>()
const t = (zh:string,en:string) => props.english ? en : zh
const active = ref(false)
const prompt = ref('')
</script>

<template>
  <div class="materials" :data-category="props.category" :data-variant="props.variant">
    <template v-if="props.category==='liquid' || props.category==='frost'">
      <div class="poster" aria-hidden="true">
        <span>01 / SPECTRUM</span>
        <b>Signal.</b>
        <svg viewBox="0 0 400 140" preserveAspectRatio="none">
          <path d="M-5 90 60 55 100 74 182 9 250 79 293 57 337 91 410 18" />
          <path d="M-5 122 60 87 100 106 182 41 250 111 293 89 337 123 410 50" />
        </svg>
      </div>
      <strong class="glass">
        <span>{{ props.category==='liquid'?t('液态玻璃','Liquid glass'):t('磨砂玻璃','Frosted glass') }}</span>
        <b>24.8°</b>
        <span>↗ 12%</span>
      </strong>
      <strong class="solid">{{ t('实色','Solid') }}</strong>
    </template>
    <div v-else class="specimen">
      <template v-if="props.variant==='accessible-and-ethical'">
        <b class="headline">Aa 18:1</b>
        <label><input type="checkbox" v-model="active"> {{ t('高对比度','High contrast') }}</label>
        <div class="action">{{ active?t('✓ 已启用','✓ Enabled'):t('默认显示','Default view') }}</div>
      </template>
      <template v-else-if="props.category==='swiss'">
        <div class="line"><b>01 — 04</b> Zürich, CH</div>
        <b class="headline">Helvetica<span>.</span></b>
        <div class="line"><b>1957</b> Neue Haas Grotesk</div>
      </template>
      <template v-else-if="props.category==='flat'">
        <b>{{ t('本周进度','Weekly progress') }}</b>
        <div class="blocks"><b>72%</b><b>18</b><b>06</b></div>
        <div class="line">{{ t('已完成','Completed') }}<b>18 / 25</b></div>
      </template>
      <template v-else-if="props.category==='oled'">
        <div class="line">{{ t('实时心率','Live pulse') }} <span>● LIVE</span></div>
        <b class="headline">72 <small>BPM</small></b>
        <svg viewBox="0 0 320 60" aria-hidden="true">
          <path d="M0 34H40L50 23 60 40 74 4 89 55 103 34H160L170 23 180 40 194 4 209 55 223 34H320"/>
        </svg>
      </template>
      <template v-else-if="props.variant==='brutalism'">
        <div class="line"><b>NO. 08</b> 18:00 UTC</div>
        <b class="headline">TYPE!</b>
        <button class="action" type="button" @click="active=!active">
          {{ active?t('已预约 ✓','Booked ✓'):t('预约席位 ↗','Book a seat ↗') }}
        </button>
      </template>
      <template v-else-if="props.variant==='vibrant-and-block-based'">
        <b class="headline">POP!</b>
        <div class="blocks"><b>✳</b><b>◒</b><b>↗</b></div>
      </template>
      <template v-else-if="props.variant==='motion-driven'">
        <b>{{ t('缓动曲线','Easing') }} · {{ active?'Linear':'Ease out' }}</b>
        <svg viewBox="0 0 320 100" aria-hidden="true">
          <path :d="active?'M5 95L315 5':'M5 95Q80 5 315 5'" />
        </svg>
        <button class="action" type="button" @click="active=!active">{{ t('切换曲线','Switch curve') }} · 240 ms</button>
      </template>
      <template v-else-if="props.variant==='micro-interactions'">
        <b>{{ t('消息中心','Inbox') }}</b>
        <div class="line">{{ t('新消息提醒','Notifications') }}
          <button type="button" role="switch" :aria-checked="active" :aria-label="t('提醒','Alerts')" @click="active=!active">
            {{ active?'✓':'○' }}
          </button>
        </div>
      </template>
      <template v-else-if="props.variant==='ai-native-ui'">
        <b>✦ {{ t('创作助手','Writing assistant') }}</b>
        <input v-model="prompt" :aria-label="t('提问','Prompt')" :placeholder="t('想了解什么？','Ask anything…')">
        <div class="pills">
          <button v-for="idea in [t('总结','Summarize'),t('改写','Rewrite')]" :key="idea" type="button" @click="prompt=idea">
            {{ idea }} ↗
          </button>
        </div>
      </template>
      <template v-else>
        <div class="line">{{ t('本月访问量','Monthly visits') }} <span>↗ 18.2%</span></div>
        <b class="headline">24,860</b>
        <div v-for="(value,i) in [84,62,35,22]" :key="i" class="metric">
          <b>0{{ i+1 }}</b><i :style="{width:value+'%'}"></i>{{ value }}%
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.materials {
  position:relative; isolation:isolate; align-self:stretch; width:100%; min-height:17rem;
  display:flex; align-items:center; justify-content:center; gap:4%; container-type:inline-size;
  font:500 .94rem/1.4 system-ui,sans-serif; font-variant-numeric:tabular-nums;
  color:var(--surface-text); background:color-mix(in srgb,Canvas 93%,var(--surface-accent));
}
.materials * { box-sizing:border-box }
.materials svg { display:block; width:100%; fill:none; stroke:var(--surface-accent); stroke-width:3 }
.materials:has(.glass) { min-height:clamp(17rem,46vw,22rem) }
.materials .poster {
  --ui-poster-sun:#ffbf00; --ui-poster-coral:#ff5363;
  --ui-poster-violet:#6835ef; --ui-poster-blue:#065de2; --ui-poster-mint:#0ddad4;
  position:absolute; inset:0; z-index:-1; overflow:hidden; padding:5%; color:CanvasText;
  background:radial-gradient(circle at 75% 38%,var(--ui-poster-sun) 0 19%,transparent 19.3%),
    radial-gradient(ellipse at 16% 80%,var(--ui-poster-coral) 0 27%,transparent 27.3%),
    linear-gradient(142deg,transparent 43%,var(--ui-poster-violet) 43.2%,var(--ui-poster-blue) 78%,var(--ui-poster-mint) 78.2%);
}
.materials .poster span { letter-spacing:.18em; font:bold .75rem monospace }
.materials .poster b { display:block; font:900 24cqi/.94 Arial,sans-serif; letter-spacing:-.09em }
.materials .poster svg { position:absolute; inset:43% 0 0; height:46%; stroke:white; stroke-width:4 }
.materials .poster path + path { stroke:black; stroke-width:2 }
.materials strong {
  position:relative; padding:4%; border-radius:var(--radius); background:Canvas; color:CanvasText;
  text-align:center; font-size:clamp(.8rem,3.6cqi,1.1rem);
}
.materials .solid { align-self:flex-end; margin-bottom:7% }
.materials .glass { display:grid; width:53%; margin-top:10%; text-align:start; gap:.3rem; border:2px solid Canvas }
.materials .glass b { font-size:12cqi; letter-spacing:-.065em; line-height:1.2 }
@media (prefers-reduced-transparency:no-preference) and (forced-colors:none) {
  @supports (backdrop-filter:blur(1px)) {
    .materials .glass {
      --rim:color-mix(in srgb,white var(--highlight),transparent);
      background:color-mix(in srgb,Canvas var(--opacity),transparent);
      border-color:var(--rim); backdrop-filter:blur(var(--blur));
      box-shadow:0 10px 28px color-mix(in srgb,var(--surface-text) 19%,transparent),inset 0 0 15px var(--rim);
      text-shadow:0 0 2px Canvas,0 0 5px Canvas,0 0 9px Canvas;
    }
    .materials[data-category=liquid] .glass {
      background-image:linear-gradient(150deg,var(--rim),transparent 26% 68%,var(--rim));
      box-shadow:inset 3px 3px 4px var(--rim), inset -4px -5px 6px var(--rim),
        inset 0 -8px 12px color-mix(in srgb,var(--surface-accent) 27%,transparent),0 15px 28px color-mix(in srgb,var(--surface-text) 33%,transparent);
    }
  }
}
.materials .specimen {
  width:86%; max-width:25rem; margin-block:1.5rem; padding:var(--density); background:var(--surface-solid);
  border:var(--border) solid var(--surface-accent); border-radius:var(--radius); overflow-wrap:anywhere;
  box-shadow:0 var(--shadow) calc(var(--shadow) * 2) color-mix(in srgb,black 27%,transparent);
  display:grid; grid-template-columns:minmax(0,1fr); gap:calc(var(--density) * .56);
}
.materials .headline { font:bold clamp(1.6rem,11cqi,3.5rem)/1.05 Arial,sans-serif; letter-spacing:-.055em }
.materials .line,.materials .metric {
  display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:.4rem;
  padding-block:.5rem; border-block-start:1px solid; font-size:clamp(.74rem,3.1cqi,.9rem);
}
.materials .specimen span { color:var(--surface-accent) }
.materials .specimen :is(button,input),.materials .action {
  margin:0; font:inherit; color:inherit; background:transparent; border:1px solid var(--surface-accent);
  border-radius:var(--radius); padding:.5rem; min-width:0;
}
.materials .specimen button { cursor:pointer }
.materials .specimen :focus-visible { outline:3px solid var(--surface-accent); outline-offset:3px }
.materials .specimen .action { background:var(--surface-accent); color:var(--surface-solid); font-weight:750 }
.materials[data-category=swiss] .headline span { font-size:1.3em }
.materials[data-category=swiss] .line:first-child { border-width:4px }
.materials[data-variant=brutalism] .specimen { box-shadow:var(--shadow) var(--shadow) var(--surface-text) }
.materials[data-variant=brutalism] .headline { font-size:min(17cqi,5rem); font-weight:1000; transform:rotate(-4deg) }
.materials[data-category=oled] .specimen { box-shadow:0 0 calc(var(--shadow) * 2) color-mix(in srgb,var(--surface-accent) 60%,transparent) }
.materials[data-category=oled] small { font-size:1rem; color:inherit; letter-spacing:0 }
.materials[data-category=oled] svg { filter:drop-shadow(0 0 4px color-mix(in srgb,var(--surface-accent) 53%,transparent)) }
.materials .blocks { display:grid; grid-template-columns:2fr 1fr 1fr; gap:.4rem }
.materials .blocks b { display:grid; place-items:center; background:var(--ui-block-warm,#ffce51); height:5rem; font-size:6cqi }
.materials .blocks b:first-child { background:var(--surface-accent); color:white }
.materials .blocks b:last-child { background:var(--ui-block-coral,#ffa998) }
.materials[data-variant=vibrant-and-block-based] .blocks { grid-template-columns:repeat(3,minmax(0,1fr)) }
.materials[data-variant=vibrant-and-block-based] .blocks b { width:100%; border-radius:50%; aspect-ratio:1; height:auto }
.materials .metric { display:grid; grid-template-columns:2rem 1fr 3rem; border-color:color-mix(in srgb,currentColor 25%,transparent); padding-block:.25rem }
.materials .metric i { height:.45rem; background:var(--surface-accent) }
.materials .pills { display:flex; flex-wrap:wrap; gap:.5rem; font-size:.82rem }
.materials .specimen input:not([type=checkbox]) { width:100%; background:white; padding:.9rem }
.materials .specimen input::placeholder { color:var(--surface-text) }
.materials .specimen [role=switch] { width:4rem; border-radius:2rem; text-align:left }
.materials .specimen [aria-checked=true] { text-align:right; background:var(--surface-accent); color:white }
@media (forced-colors:active) {
  .materials .metric i { border:2px solid Highlight }
  .materials svg { stroke:CanvasText }
}
</style>
