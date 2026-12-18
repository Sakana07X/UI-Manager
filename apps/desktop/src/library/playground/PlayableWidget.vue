<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

type Config = { kind:string; duration:number; english:boolean; variables:Record<string,string|number> }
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
  if (props.config.duration<=0) return finish()
  timer = window.setTimeout(finish,props.config.duration)
}
function finish() {
  clearTimeout(timer)
  busy.value = false
  on.value = true
}
watch(() => props.config.duration,duration => {
  if (busy.value && duration<=0) finish()
})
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
  if (event.isTrusted) button.setPointerCapture(event.pointerId)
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
  <div class="playable" :data-demo="kind" :data-static="!props.config.duration" :style="props.config.variables">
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

<style scoped src="./index.css"></style>
