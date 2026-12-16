<script setup lang="ts">
import { selection as referenceItem, useCopy } from '../kit/useDesignKit'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { UiBadge, UiButton, UiRange, UiSelect } from '@ui-manager/components'
import { lang, t } from '../../preferences'
import { sources } from '../../components/references'
import ToolIcon from '../../components/ToolIcon.vue'
import type { Entry, Selection } from '../showcase/BuiltinCatalog'

const props = defineProps<{ entries:Entry[]; disabled:boolean; selection:Selection }>()
const presets = computed(() => props.entries.map(e => ({
  value:e.id, label:sources.get(e.sourceId)?.name+' · '+e.title[lang.value],
})))
const modes = computed(() => [
  { value:'press', label:t('按钮按压','Button press') }, { value:'card', label:t('卡片入场','Card entry') },
  { value:'drawer', label:t('抽屉滑入','Drawer slide') }, { value:'switch', label:t('开关切换','Switch') },
])
const curves = ['ease-out','cubic-bezier(.2,.8,.2,1)','cubic-bezier(.34,1.56,.64,1)','linear',
  'ease','ease-in-out','cubic-bezier(.34,1.3,.64,1)','cubic-bezier(.22,1,.36,1)','cubic-bezier(.4,0,.2,1)','steps(1,end)']
const options = computed(() => [
  ...curves.map(value => ({ value, label:value })),
  { value:'none', label:t('瞬时切换','Instant') },
])
const preset = ref('')
const current = computed(() => props.entries.find(e => e.id===preset.value) ?? props.entries[0]!)
const mode = ref('press'), duration = ref(180), easing = ref('ease-out'), amount = ref(8)
const root = ref<HTMLElement>(), sample = ref<HTMLElement>()
const media = matchMedia('(prefers-reduced-motion: reduce)')
const reduced = ref(media.matches)
const blocked = computed(() => props.disabled || reduced.value || easing.value==='none')
const on = ref(false), played = ref(false), playing = ref(false)
const { copy, copied, fallback:manual, reset } = useCopy()
let animation:Animation | undefined

function preference() { reduced.value = media.matches }
media.addEventListener('change',preference)
onBeforeUnmount(() => {
  media.removeEventListener('change',preference)
  stop()
})

function curve(raw:string) {
  const exact = curves.find(c => raw.includes(c))
  if (exact) return exact
  if (/springy|back|elastic/.test(raw)) return 'cubic-bezier(.34,1.56,.64,1)'
  if (/discrete|step/.test(raw)) return 'steps(1,end)'
  if (/none$|no interpolation/.test(raw)) return 'none'
  return /inOut/.test(raw) ? 'ease-in-out' : 'ease-out'
}

function objectFor(id:string, trigger='') {
  if (/switch|checked/.test(id+' '+trigger)) return 'switch'
  if (/drawer|sidebar/.test(id+' '+trigger)) return 'drawer'
  if (/press|button|hover/.test(id+' '+trigger)) return 'press'
  return 'card'
}

function select(id:string) {
  preset.value = id
  const timing = current.value.timing
  const raw = timing?.duration ?? ''
  const range = raw.match(/^(\d+)(?:[-–](\d+))?\s*ms/)
  const ms = range?.[2] ? (Number(range[1])+Number(range[2]))/2 : Number(range?.[1] ?? 240)
  duration.value = Math.max(40, Math.min(600, ms))
  easing.value = curve(timing?.easing ?? '')
  mode.value = objectFor(id, timing?.trigger)
  amount.value = mode.value==='press' ? 5 : 24
  stop()
  on.value = played.value = false
  reset()
}
select(props.entries.find(e=>e.id==='animation-handbook-press-scale')?.id ?? current.value.id)
function load(entry:Entry) {
  select(entry.id)
  root.value?.focus({ preventScroll:true })
  root.value?.scrollIntoView({ block:'start' })
}
defineExpose({ load })

const transform = computed(() => {
  if (mode.value==='press') return 'scale('+(100-amount.value)/100+')'
  if (mode.value==='card') return 'translateY('+amount.value+'px)'
  const offset = mode.value==='switch' && on.value ? -amount.value : amount.value
  return 'translateX('+offset+'px)'
})
const fade = computed(() => mode.value==='card' || mode.value==='drawer')
const result = computed(() => {
  if (!played.value) return t('点击对象试播','Click the object to preview')
  if (playing.value) return t('播放中','Playing')
  if (mode.value==='switch') return on.value?t('已开启','On'):t('已关闭','Off')
  return on.value?t('已完成','Complete'):t('已重播','Replayed')
})
function stop() {
  animation?.cancel()
  playing.value = false
}
function play() {
  stop()
  on.value = !on.value
  played.value = true
  if (blocked.value || !sample.value) return
  playing.value = true
  animation = sample.value.animate([
    { transform:transform.value, opacity:fade.value ? .2 : 1 }, { transform:'none', opacity:1 },
  ], { duration:duration.value, easing:easing.value })
  animation.onfinish = event => { if (event.target===animation) playing.value = false }
}
watch([mode, duration, easing, amount, blocked], () => {
  stop()
  on.value = played.value = false
}, { flush:'sync' })

const css = computed(() => blocked.value ? '.sample { animation: none; transform: none; opacity: 1; }' :
  `@media (prefers-reduced-motion: no-preference) {
  .sample { animation: arrive ${duration.value}ms ${easing.value}; }
  @keyframes arrive {
    from { transform: ${transform.value}; opacity: ${fade.value ? .2 : 1}; }
    to { transform: none; opacity: 1; }
  }
}`)
const vue = computed(() => `<script setup>
import { ref } from 'vue'
const replay = ref(0)
<\/script>

<template>
  <button type="button" @click="replay++">Replay</button>
  <Transition appear enter-active-class="sample">
    <div :key="replay"><slot>Preview</slot></div>
  </Transition>
</template>

<style scoped>
${css.value}
</style>`)
const item = computed(() => referenceItem(current.value, vue.value))
watch([css, lang], reset, { flush:'sync' })
</script>

<template>
  <section ref="root" tabindex="-1" data-motion-playground :data-playing="playing" :data-blocked="blocked" aria-labelledby="lab-title">
    <header>
      <h2 id="lab-title">{{ t('动效游乐场','Motion playground') }}</h2>
      <UiBadge tone="brand">{{ entries.filter(e=>e.timing).length }} {{ t('个参数预设','timed presets') }}</UiBadge>
    </header>
    <div class="workbench">
      <div class="controls">
        <UiSelect :model-value="preset" @update:model-value="select" :options="presets" data-preset :label="t('来源与预设','Source & preset')" />
        <p class="raw">
          {{ t('原文','Source') }} · {{ current.timing ? Object.values(current.timing).join(' · ') : t('未指定时间参数','No timing specified') }}
        </p>
        <p>{{ t('区间取中值，多段取首段。超出范围、非定时或无参数时使用近似示例。',
          'Ranges use midpoints, sequences use the first step. Other values are clamped or approximated for preview.') }}</p>
        <UiSelect v-model="mode" :options="modes" data-mode :label="t('演示对象','Object')" />
        <UiSelect v-model="easing" :options="options" data-easing :label="t('缓动曲线','Easing')" />
        <UiRange v-model="duration" :min="40" :max="600" data-duration :label="t('时长','Duration')+' (ms)'" />
        <UiRange v-model="amount" :min="1" :max="40" data-amount
          :label="mode==='press'?t('缩小幅度 (%)','Shrink (%)'):t('位移 (px)','Distance (px)')" />
      </div>
      <div class="preview">
        <div class="stage">
          <button type="button" :class="mode" data-stage :role="mode==='switch'?'switch':undefined"
            :aria-checked="mode==='switch'?on:undefined" :aria-label="t('试播','Preview')" @click="play">
            <span v-if="mode==='switch'" class="rail" :style="{ '--offset':amount+'px' }"><i ref="sample" /></span>
            <span v-else ref="sample" class="object">
              <ToolIcon :name="mode==='press'?'play':mode==='card'?'library':'expand'" size="1.3rem" />
              {{ mode==='press'?t('点按','Press'):mode==='card'?t('内容卡片','Content card'):t('详情抽屉','Details drawer') }}
            </span>
          </button>
        </div>
        <p role="status" class="result">
          {{ result }}
          · {{ blocked?0:duration }} ms
        </p>
        <strong v-if="blocked" data-static>
          {{ disabled?t('项目已禁用动效','Project motion is off'):reduced?t('系统已减弱动效','Reduced motion is on'):t('瞬时预设','Instant preset') }}
          · {{ t('仅切换状态','State changes only') }}
        </strong>
        <UiButton data-play @click="play"><ToolIcon name="play" />{{ played?t('重播','Replay'):t('播放','Play') }}</UiButton>
      </div>
    </div>
    <footer>
      <UiButton variant="secondary" data-copy-css @click="copy(css,'css')">{{ t('复制 CSS 代码','Copy CSS') }}</UiButton>
      <UiButton variant="secondary" data-copy-transition @click="copy(vue,'vue')">{{ t('复制 Vue 片段','Copy Vue') }}</UiButton>
      <UiButton variant="quiet" :aria-pressed="selection.has(item.id)" @click="selection.toggle(item)">{{ selection.label(item.id) }}</UiButton>
      <span role="status">{{ copied?t('已复制 ','Copied ')+copied.toUpperCase():manual?t('请手动复制下方代码。','Copy the code below manually.'):'' }}</span>
    </footer>
    <pre v-if="manual" tabindex="0">{{ manual==='css'?css:vue }}</pre>
  </section>
</template>

<style scoped>
section { border-block:1px solid var(--rule); padding-block:1.25rem; scroll-margin-block-start:.8rem }
section:focus-visible,button:focus-visible { outline:2px solid var(--ui-brand); outline-offset:3px }
header,footer { display:flex; gap:.6rem; flex-wrap:wrap; align-items:center }
h2 { font-size:1.2rem }
.workbench { margin-block:1rem; display:grid; gap:1.2rem; grid-template-columns:minmax(0,1fr) minmax(0,1.25fr) }
.controls,.preview { display:grid; grid-template-columns:minmax(0,1fr); gap:.65rem }
p { color:var(--ui-text-secondary); font-size:.85rem }
.raw { font-family:var(--ui-mono,monospace); color:var(--ui-text-primary) }
.preview { justify-items:center; grid-template-rows:1fr auto; background:var(--accent-wash); padding:1rem; border-radius:.85rem; text-align:center }
.stage { width:100%; align-self:stretch; display:grid; place-items:center; min-height:12rem; overflow:clip }
.stage button { display:grid; border:0; padding:0; background:none; color:inherit; cursor:pointer; font:inherit; border-radius:var(--ui-control-radius) }
.object { display:flex; align-items:center; gap:.65rem; background:var(--ui-brand); color:var(--ui-text-inverse);
  padding:1rem 1.4rem; font-weight:600; border-radius:var(--ui-control-radius) }
.card .object,.drawer .object { background:var(--ui-bg-surface); color:var(--ui-text-primary); border:1px solid var(--rule); min-height:7rem }
.drawer { justify-self:end; margin-right:.4rem }
.drawer .object { min-height:10rem; align-items:start }
.rail { display:flex; padding:.4rem; border-radius:2rem; background:var(--ui-bg-surface); border:1px solid var(--rule) }
i { border-radius:50%; background:var(--ui-text-secondary); width:2rem; height:2rem; margin-right:var(--offset) }
[aria-checked=true] .rail { background:var(--ui-brand) }
[aria-checked=true] i { margin:0 0 0 var(--offset); background:var(--ui-text-inverse) }
pre { white-space:pre-wrap; font:.85rem/1.6 var(--ui-mono,monospace); user-select:text; padding:1rem; background:var(--ui-bg-subtle) }
@container (width < 40rem) {
  .workbench { grid-template-columns:minmax(0,1fr); gap:.75rem }
  .controls { gap:.35rem }
  .preview { gap:.35rem; padding:.75rem }
  .stage { min-height:6rem }
  .drawer .object { min-height:8rem }
}
</style>
