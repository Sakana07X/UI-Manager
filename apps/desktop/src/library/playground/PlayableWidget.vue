<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

type Config = { kind:string; duration:number; amount:number; easing:string; english:boolean }
const props = defineProps<{ config:Config }>()
const kind = computed(() => props.config.kind)
const text = (zh:string,en:string) => props.config.english ? en : zh
const on = ref(false)
const count = ref(0)
const busy = ref(false)
const manual = ref(false)
const trigger = ref<HTMLButtonElement>()
const actions = ref<HTMLElement>()
const hint = ref(false)
const hover = ref(false)
const dismissed = ref(false)
const visible = computed(() => !dismissed.value && (hover.value || hint.value || on.value))
const step = ref(1)
const choice = ref('')
const held = ref(false)
let timer:number
let request = 0
const variables = computed(() => ({
  '--scale':1+props.config.amount/200, '--dim':.9-props.config.amount/100,
  '--time':props.config.duration+'ms', '--amount':props.config.amount+'px',
  '--curve':props.config.easing==='none'?'linear':props.config.easing,
}))
const labels = computed(() => ({
  'big-baboon':text('挤压回弹','Squash'), 'brave-emu':text('扭转卡片','Twist'),
  'strange-hound':text('按下发光','Glow'), 'visible-focus':text('聚焦此处','Focus here'),
  'press-opacity':text('按住试试','Hold me'), 'interaction-release':text('按住再松开','Hold & release'),
  press:text('点按','Press'), card:text('卡片入场','Reveal card'), drawer:text('滑入详情','Slide in'),
} as Record<string,string>))

function reset() {
  clearTimeout(timer)
  request++
  on.value = busy.value = manual.value = false
}
onBeforeUnmount(reset)
watch(kind,reset)
async function copy() {
  reset()
  const token = request
  try {
    await navigator.clipboard.writeText('UI Manager')
    if (token!==request) return
    on.value = true
    timer = window.setTimeout(reset,1600)
  } catch {
    if (token===request) manual.value = true
  }
}
function run() {
  if (busy.value && kind.value==='actions-send') return
  if (busy.value) return reset()
  reset()
  busy.value = true
  count.value++
  timer = window.setTimeout(finish,props.config.duration)
}
function finish() {
  clearTimeout(timer)
  busy.value = false
  on.value = true
}
watch(() => props.config.duration,() => { if (busy.value) finish() })
async function radial(value='') {
  choice.value = value
  on.value = !on.value
  await nextTick()
  const target = on.value ? actions.value?.querySelector('button') : trigger.value
  target?.focus()
}
function closeMenu(event:KeyboardEvent) {
  if (!on.value) return
  event.stopPropagation()
  event.preventDefault()
  radial()
}
function hold(event:PointerEvent) {
  if (!event.isPrimary || event.button!==0) return
  const button = event.currentTarget as HTMLButtonElement
  button.setPointerCapture(event.pointerId)
  held.value = true
}
function release() { held.value = false }
onMounted(() => {
  if (kind.value==='interaction-release' || kind.value==='press-opacity') window.addEventListener('blur',release)
})
onBeforeUnmount(() => window.removeEventListener('blur',release))
function toggle() {
  on.value = !on.value
  count.value++
}
</script>

<template>
  <div class="playable" :data-demo="kind" :data-static="!props.config.duration" :style="variables">
    <template v-if="kind==='actions-copy'">
      <button type="button" :data-copied="on" aria-live="polite" @click="copy">
        <svg v-if="!on" aria-hidden="true" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 5V3H3V15H5"/></svg>
        <span :key="+on" :class="{reveal:on}">{{ on?text('已复制 ✓','Copied ✓'):text('复制','Copy') }}</span>
      </button>
      <code v-if="manual" tabindex="0" role="status">{{ text('请手动复制','Copy manually') }} · UI Manager</code>
    </template>
    <button v-else-if="kind==='actions-send'" type="button" :aria-disabled="busy" aria-live="polite" @click="run">
      <svg :key="count" :class="{ flight:busy }" aria-hidden="true" viewBox="0 0 24 24"><path d="M2 10 21 3 14 22 10 14 2 10ZM10 14 21 3"/></svg>
      {{ busy?text('发送中','Sending'):on?text('已发送','Sent'):text('发送','Send') }}
    </button>
    <button v-else-if="kind==='actions-download'" type="button" :data-busy="busy" :data-done="on" aria-live="polite" @click="run">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle v-if="busy" class="ring" cx="12" cy="12" r="10" pathLength="100"/>
        <path v-else :d="on?'M4 12l5 5L20 6':'M12 3V16M6 10l6 6 6-6M4 20H20'"/>
      </svg>
      {{ busy?text('取消下载','Cancel'):on?text('下载完成','Complete'):text('下载','Download') }}
    </button>
    <button v-else-if="kind==='actions-bell'" type="button" :aria-pressed="on" @click="toggle">
      <svg :key="count" :class="{ swing:count }" aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 17V15Q6 14 6 9A6 6 0 0 1 18 9Q18 14 20 15V17ZM10 20Q12 23 14 20"/>
        <circle v-if="on" cx="18" cy="6" r="4" fill="var(--ui-danger,Mark)" stroke="var(--sheet)"/>
      </svg>{{ on?text('通知已开','Alerts on'):text('通知','Alerts') }}
    </button>
    <button v-else-if="kind==='actions-hint'" type="button" :aria-expanded="visible"
      @mouseenter="hover=true; dismissed=false" @mouseleave="hover=false" @focus="hint=true; dismissed=false"
      @blur="hint=on=false" @click="on=!on; dismissed=!on"
      @keydown.esc="if (visible) { $event.preventDefault(); dismissed=true; on=false }">
      {{ text('查看提示','Show hint') }} ⓘ
      <span v-if="visible" class="bubble reveal" role="tooltip">{{ text('检查输入后重试','Check and retry') }}</span>
    </button>
    <div v-else-if="kind==='gestures-radial'" class="radial" @keydown.esc="closeMenu">
      <button ref="trigger" type="button" :aria-expanded="on" :aria-label="text('快捷操作','Quick actions')" @click="radial()">{{ on?'−':choice||'+' }}</button>
      <div v-if="on" ref="actions" role="group" :aria-label="text('选择标记','Pick a mark')">
        <button v-for="(icon,i) in ['★','♥','◆']" :key="icon" type="button" :style="{'--i':i-1}"
          :aria-label="[text('星标','Star'),text('喜欢','Like'),text('标记','Mark')][i]" @click="radial(icon)">{{ icon }}</button>
      </div>
    </div>
    <div v-else-if="kind==='gestures-step'" class="steps">
      <button type="button" :disabled="step===1" :aria-label="text('上一步','Previous')" @click="step--">←</button>
      <span role="status">{{ step }} / 3
        <span class="dots"><i v-for="i in 3" :key="i" :aria-current="i===step?'step':undefined" :class="{done:i<=step}" /></span>
      </span>
      <button type="button" :disabled="step===3" :aria-label="text('下一步','Next')" @click="step++">→</button>
    </div>
    <button v-else-if="['interaction-release','press-opacity'].includes(kind)" type="button" :data-held="held"
      @pointerdown="hold" @pointerup="release" @lostpointercapture="release" @pointercancel="release"
      @keydown.space="held=true" @keydown.enter="held=true" @keyup="release" @blur="release">{{ labels[kind] }}</button>
    <button v-else-if="['switch','warm-falcon','face-switch'].includes(kind)" type="button" role="switch"
      :aria-checked="on" :aria-label="text('切换','Switch')" @click="toggle">
      <span class="track"><i><b>{{ on?'✓':'○' }}</b></i></span>{{ on?text('开','On'):text('关','Off') }}
    </button>
    <button v-else-if="kind==='ugly-dog'" type="button" :aria-expanded="on" @click="toggle">
      <span class="cross" aria-hidden="true" />{{ on?text('收起','Collapse'):text('展开','Expand') }}
      <span v-if="on" class="bubble reveal">{{ text('更多选项','More options') }}</span>
    </button>
    <button v-else-if="kind==='white-parrot'" type="button" role="checkbox" :aria-checked="on" @click="toggle">
      <span class="tick">{{ on?'✓':'' }}</span>{{ text('收藏','Favorite') }}
    </button>
    <label v-else-if="['afraid-yak','tame-sloth','mean-wolverine'].includes(kind)">
      <input type="text" autocomplete="off" placeholder=" " />
      <span><i v-for="(letter,i) in text('项目名称','Project')" :key="letter" :style="{'--i':i}">{{ letter }}</i></span>
    </label>
    <button v-else-if="['fluffy-fox','cold-ape'].includes(kind)" type="button" @click="toggle">
      <span :key="count" class="loader" :class="{ running:count }" aria-hidden="true"><i v-for="n in kind==='fluffy-fox'?4:2" :key="n" :style="{'--i':n-1}" /></span>
      {{ count?text('重播','Replay'):text('加载','Load') }}
    </button>
    <button v-else type="button" :aria-pressed="on" @click="toggle">
      <span :key="count" :class="{ replay:count }">{{ labels[kind] }} {{ on?'✓':'↗' }}</span>
    </button>
  </div>
</template>

<style scoped>
.playable {
  --accent:var(--sample-accent,LinkText);
  --sheet:var(--sample-sheet,Canvas);
  --ink:var(--sample-ink,CanvasText);
  --ease:var(--time) var(--curve);
  display:grid; place-items:center; align-content:center; gap:.45rem; min-height:9rem;
  width:100%; color:var(--ink); font:600 .94rem/1.4 system-ui,sans-serif;
}
.playable button,.playable input {
  position:relative; display:inline-flex; justify-content:center; align-items:center; gap:.6rem; min-height:2.75rem;
  border:1px solid color-mix(in srgb,var(--accent) 28%,transparent); border-radius:.85rem;
  padding:.6rem 1.05rem; color:var(--accent); background:var(--sheet); font:inherit;
  box-shadow:0 3px 0 color-mix(in srgb,var(--accent) 18%,transparent),0 6px 15px color-mix(in srgb,var(--ink) 8%,transparent);
  cursor:pointer; touch-action:manipulation; transition:box-shadow var(--ease),transform var(--ease);
}
.playable button:is(:hover,[aria-pressed=true],[aria-checked=true]) {
  background:color-mix(in srgb,var(--accent) 10%,var(--sheet)); border-color:currentColor;
}
.playable button:focus-visible,.playable input:focus-visible,.playable[data-demo=visible-focus] button:focus {
  outline:2px solid var(--accent); outline-offset:3px;
}
.playable[data-demo=actions-send] button,.playable .radial > button {
  background:var(--accent); color:var(--sheet); border-radius:2rem;
}
.playable[data-demo=actions-bell] button { border-radius:2rem }
.playable:is([data-demo=card],[data-demo=drawer]) button { border:none; background:none; box-shadow:none }
.playable:is([data-demo=card],[data-demo=drawer]) span {
  display:grid; place-items:center; padding:1.4rem; border-radius:.85rem; border:1px solid; background:var(--sheet);
}
.playable[data-demo=drawer] span { min-height:7rem; border-inline-start:.45rem solid }
.playable button:disabled { opacity:.55; cursor:default }
.playable svg { width:1.4rem; height:1.4rem; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round }
.playable code { font-size:.8rem; user-select:text }
.playable .bubble {
  position:absolute; bottom:calc(100% + .45rem); padding:.35rem .7rem; white-space:nowrap; font-size:.82rem;
  background:var(--ink); color:var(--sheet); border-radius:.5rem;
}
.playable .steps,.playable .dots,.playable .loader { display:flex; align-items:center; gap:.65rem; text-align:center }
.playable .steps button,.playable .radial button { border-radius:50%; width:2.75rem; padding:0; font-size:1.2rem }
.playable .dots { margin-top:.4rem; gap:.25rem }
.playable .dots i { width:.7rem; height:.35rem; border-radius:1rem; border:1px solid var(--accent); transition:width var(--ease) }
.playable .done { background:var(--accent) }
.playable .dots [aria-current] { width:calc(.7rem + var(--amount)) }
.playable .radial { position:relative; margin-top:2.6rem }
.playable .radial div button { position:absolute; left:calc(var(--i) * 3.3rem); bottom:calc(3.15rem - var(--i) * var(--i) * 1.6rem) }
.playable [data-held=true] { opacity:var(--dim); text-decoration:underline }
.playable[data-demo=press-opacity] button { transition:opacity var(--ease) }
.playable .track { display:flex; padding:.25rem; background:var(--ink); border-radius:2rem; transition:background var(--ease) }
.playable .track i {
  display:grid; place-items:center; width:1.7rem; height:1.7rem; border-radius:50%; background:var(--sheet);
  margin-inline-end:calc(.75rem + var(--amount)); font-style:normal; transition:transform var(--ease);
}
.playable [aria-checked=true] .track { background:var(--accent) }
.playable [aria-checked=true] i { margin-inline:calc(.75rem + var(--amount)) 0 }
.playable .cross,.playable .cross::after { display:block; width:1.2rem; height:2px; background:currentColor }
.playable .cross::after { content:""; transform:rotate(90deg); transition:transform var(--ease) }
.playable [aria-expanded=true] .cross::after { transform:none }
.playable .tick { width:1.4rem; height:1.4rem; border-radius:.4rem; border:1px solid currentColor }
.playable .tick { transition:background var(--ease),box-shadow var(--ease) }
.playable [aria-checked=true] .tick { background:var(--accent); color:var(--sheet); box-shadow:0 0 var(--amount) var(--accent) }
.playable label { position:relative; width:min(80%,13rem); color:var(--accent) }
.playable label span { position:absolute; left:1rem; top:.7rem; pointer-events:none }
.playable input { width:100%; box-sizing:border-box; cursor:text; color:var(--ink) }
.playable label i { display:inline-block; font-style:normal }
.playable input:is(:focus,:not(:placeholder-shown)) + span i { top:-2.3rem; position:relative }
.playable[data-demo=tame-sloth] input:not(:focus) { box-shadow:inset 0 3px 8px color-mix(in srgb,var(--ink) 20%,transparent) }
.playable[data-demo=mean-wolverine] label::after {
  content:""; display:block; position:absolute; bottom:0; left:5%; height:3px; background:currentColor;
  width:0; transition:width var(--ease); box-shadow:0 0 calc(var(--amount) * .2) currentColor;
}
.playable[data-demo=mean-wolverine] label:focus-within::after { width:90% }
.playable .loader { gap:.2rem }
.playable .loader i { background:currentColor; width:.35rem; height:1rem; border-radius:1rem }
.playable[data-demo=cold-ape] .loader { display:grid; place-items:center }
.playable[data-demo=cold-ape] .loader i {
  grid-area:1/1; background:none; width:calc(1.6rem - var(--i) * .7rem); height:auto; aspect-ratio:1;
  border:2px solid; border-left-color:transparent; transform:rotate(calc(var(--i) * 180deg));
}
@media (prefers-reduced-motion:no-preference) {
  .playable[data-static=false] {
    &[data-demo=afraid-yak] label i { position:relative; top:0 }
    &[data-demo=afraid-yak] input:is(:focus,:not(:placeholder-shown)) + span i { top:calc(-2.2rem - var(--amount) * .25) }
    & .flight { animation:flight var(--ease) }
    & .swing { transform-origin:top; animation:swing var(--ease) }
    & .ring { stroke-dasharray:100; animation:progress var(--ease); filter:drop-shadow(0 0 calc(var(--amount) * .25) currentColor) }
    & .reveal,& .radial div button,& .replay { animation:reveal var(--ease) }
    & .running i { animation:stretch var(--ease) calc(var(--time) * var(--i) * .15) }
    &[data-demo=cold-ape] .running i { animation-name:spin }
    &[data-demo=drawer] .replay { animation-name:slide }
    &[data-demo=press] .replay { animation-name:press }
    &[data-demo=interaction-release] [data-held=true] { transform:translateX(var(--amount)) }
    &[data-demo=visible-focus] button { transition:outline-offset var(--ease); outline-offset:0 }
    &[data-demo=visible-focus] button:focus { outline-offset:calc(2px + var(--amount) * .4) }
    & [aria-checked=true] .track i { margin-inline:0 calc(.75rem + var(--amount)); transform:translateX(calc(.75rem + var(--amount))) }
    &[data-demo=face-switch] [aria-checked=true] .track i { transform:translateX(calc(.75rem + var(--amount))) rotateY(180deg) }
    &[data-demo=face-switch] [aria-checked=true] .track b { transform:rotateY(180deg) }
    &[data-demo=big-baboon] button:is(:hover,:focus-visible),&[data-demo=big-baboon] .replay { animation:squash var(--ease) }
    &[data-demo=strange-hound] button:is(:hover,:focus-visible) { box-shadow:0 0 var(--amount) var(--accent) }
    &[data-demo=strange-hound] button:active { box-shadow:inset 0 2px 8px var(--accent) }
    &[data-demo=brave-emu] button:is(:hover,:focus-visible,[aria-pressed=true]) {
      transform:rotate(-5deg); border-start-start-radius:2rem; box-shadow:calc(var(--amount) * .4) .5rem var(--accent);
    }
    &[data-demo=afraid-yak] label i { transition:top var(--ease) calc(var(--i) * var(--time) * .12) }
    &[data-demo=tame-sloth] input:focus { transform:scale(var(--scale)) }
  }
@keyframes flight { 65% { transform:translate(var(--amount),calc(-1 * var(--amount))); opacity:0 } }
@keyframes swing { 25%,75% { transform:rotate(24deg) translateX(calc(var(--amount) * .3)) } 50% { transform:rotate(-24deg) } }
@keyframes progress { from { stroke-dashoffset:100 } to { stroke-dashoffset:0 } }
@keyframes reveal { from { transform:translateY(var(--amount)); opacity:.25 } }
@keyframes slide { from { transform:translateX(var(--amount)); opacity:.25 } }
@keyframes press { 50% { transform:scale(.88) translateY(calc(var(--amount) * .25)) } }
@keyframes squash { 30% { transform:scale(var(--scale),.84) } 65% { transform:scale(.9,1.1) } }
@keyframes stretch { 50% { height:calc(1rem + var(--amount)) } }
@keyframes spin { to { rotate:1turn; box-shadow:0 0 var(--amount) currentColor } }
}
.playable[data-static=true] * { transition:none; animation:none }
@media (prefers-reduced-motion:reduce) {
  .playable { --ease:0s }
  .playable .dots [aria-current] { width:1.1rem }
}
@media (forced-colors:active) {
  .playable button { border-color:ButtonText }
  .playable .done,.playable .loader i { background:Highlight }
}
</style>
