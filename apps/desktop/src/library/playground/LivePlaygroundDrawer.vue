<script setup lang="ts">
import { computed, inject, reactive, ref, watch } from 'vue'
import { UiButton, UiDrawer, UiToggle, UiButtonGroup } from '@ui-manager/components'
import { lang, t } from '../../preferences'
import { sources, licenseLink } from '../../components/references'
import { useCopy, selection } from '../kit/useDesignKit'
import type { DesignKitApi } from '../kit/types'
import { injectPlayground } from './usePlayground'
import { settings, materialCss, materialSettings, materialTokens } from './settings'
import PlaygroundControls from './PlaygroundControls.vue'
import PlayableWidget from './PlayableWidget.vue'
import widgetSource from './PlayableWidget.vue?raw'

const widgetCss = widgetSource.split('<style scoped>')[1]!.split('<\/style>')[0]!

const { spec, close, blocked, reduced } = injectPlayground()
const current = spec.value!
const { entry, kind } = current
const origin = sources.get(entry.sourceId)!
const board = ref('light')
const speed = ref('1')
const still = ref(false)
const motion = reactive(settings(entry,kind==='widget'))
const material = reactive(materialSettings(current.kind==='material'?current:{}))
const frozen = computed(() => blocked.value || still.value || motion.easing==='none')
const duration = computed(() => frozen.value ? 0 : Math.round(motion.duration/Number(speed.value)))
const config = computed(() => ({ ...motion, duration:duration.value, english:lang.value==='en' }))
const tokens = computed(() => {
  if (kind==='material') return materialCss(material)
  const curve = motion.easing==='none' ? 'linear' : motion.easing
  return `.playable { --time: ${duration.value}ms; --curve: ${curve}; --amount: ${motion.amount}px;
  --scale: ${1+motion.amount/200}; --dim: ${.9-motion.amount/100}; }`
})
const css = computed(() => kind==='material'?tokens.value:tokens.value+'\n'+widgetCss)
const vue = computed(() => {
  if (kind==='material') return `<template>
  <div class="material glass"><slot>Glass</slot></div>
  <div class="material">Solid</div>
</template>
<style scoped>
${css.value}
<\/style>`
  return widgetSource.replace('defineProps<{ config:Config }>()','{ config: '+JSON.stringify(config.value)+' as Config }')
})
const kit = inject<DesignKitApi>('design-kit-api')!
const rejected = ref(false)
function toggleKit() {
  const before = kit.has(entry.id)
  kit.toggle(selection(entry,tokens.value))
  rejected.value = before===kit.has(entry.id)
}
const { copy, copied, fallback, reset } = useCopy()
const manual = ref<HTMLElement>()
watch(fallback, () => manual.value?.focus(), { flush:'post' })
watch([vue,lang],reset,{ flush:'sync' })
</script>

<template>
  <UiDrawer :open="true" @update:open="close" data-live-playground :data-kind="kind"
    :title="t('交互体验台','Live playground')" :close-label="t('关闭体验台','Close playground')">
    <div class="lab">
      <h3>{{ entry.title[lang] }}</h3>
      <UiButtonGroup v-model="board" data-board :label="t('底板','Backdrop')" :options="[
        {value:'light',label:t('浅色底板','Light board')},{value:'dark',label:t('深色底板','Dark board')}]" />
      <div v-if="kind!=='material'" class="row">
        <UiButtonGroup v-model="speed" data-speed :label="t('速度','Speed')" :options="[
          {value:'1',label:t('正常 1x','Normal 1x')},{value:'0.3',label:t('慢放 0.3x','Slow 0.3x')}]" />
        <UiToggle :model-value="blocked || still" @update:model-value="still=$event" data-static-toggle
          :disabled="blocked" :label="t('静态对照','Static')" />
      </div>
      <div class="stage" :data-board-color="board" :data-duration-ms="duration">
        <div v-if="kind==='material'" class="materials" :style="materialTokens(material)">
          <strong class="glass">{{ t('玻璃','Glass') }}</strong><strong>{{ t('实色','Solid') }}</strong>
        </div>
        <PlayableWidget v-else :config="config" :key="motion.kind" />
      </div>
      <p v-if="kind!=='material'" role="status">
        {{ duration }} ms · {{ frozen?t('静态对照','Static'):motion.easing }}
        <strong v-if="blocked">{{ reduced?t('系统已减弱动效','Reduced motion is on'):t('项目已禁用动效','Project motion is off') }}</strong>
      </p>
      <PlaygroundControls :kind="kind" :motion="motion" :material="material" />
      <div class="row">
        <UiButton data-copy-vue @click="copy(vue,'vue')">{{ t('复制 Vue 3','Copy Vue 3') }}</UiButton>
        <UiButton data-copy-css variant="secondary" @click="copy(css,'css')">{{ t('复制 CSS','Copy CSS') }}</UiButton>
        <UiButton data-toggle-kit variant="quiet" :aria-pressed="kit.has(entry.id)" @click="toggleKit">
          {{ kit.has(entry.id)?t('移出灵感清单','Remove from kit'):t('加入灵感清单','Add to kit') }}
        </UiButton>
      </div>
      <p role="status" v-if="rejected">{{ t('未能更新，请检查选品托盘提示。','Check the kit tray for details on the failed update.') }}</p>
      <p role="status" v-if="copied || fallback">{{ copied?t('已复制 ','Copied ')+copied.toUpperCase():t('请手动复制下方代码','Copy the code below manually') }}</p>
      <pre v-if="fallback" ref="manual" tabindex="0">{{ fallback==='css'?css:vue }}</pre>
      <details data-playground-origin>
        <summary>{{ origin.name }} · {{ origin.license }} · {{ t('署名与出处','Credits') }}</summary>
        <p>{{ origin.author }} · {{ origin.version }}</p>
        <code>{{ entry.url }}</code><code>{{ licenseLink(origin) }}</code>
        <p v-if="kind==='motion'">{{ entry.timing ? Object.values(entry.timing).join(' · ') : t('示例参数','Example settings') }}</p>
        <p v-if="kind==='motion'">{{ t('区间取中值，多段取首段。超出范围或不支持的曲线使用近似值。','Uses midpoints or first steps. Out-of-range values and unsupported curves are approximated.') }}</p>
      </details>
    </div>
  </UiDrawer>
</template>

<style scoped>
.lab { display:grid; grid-template-columns:minmax(0,1fr); gap:.8rem }
.row { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem; justify-content:space-between }
.stage {
  color-scheme:light; --sample-sheet:Canvas; --sample-ink:CanvasText;
  --sample-accent:color-mix(in srgb,CanvasText 58%,var(--ui-brand));
  display:grid; place-items:center; min-height:10rem;
  background:radial-gradient(color-mix(in srgb,CanvasText 12%,transparent) 1px,transparent 1px) 0 0/14px 14px,
    color-mix(in srgb,Canvas 94%,var(--ui-brand));
  border-radius:var(--ui-control-radius); border:1px solid var(--rule); overflow:clip;
}
[data-board-color=dark] { color-scheme:dark }
.materials { display:flex; gap:.7rem; padding:1rem; background:linear-gradient(125deg,var(--ui-info-subtle),var(--ui-danger-subtle),var(--ui-warning-subtle)); border-radius:1rem }
.materials strong { padding:1.7rem .9rem; border-radius:var(--radius); background:var(--ui-bg-surface); color:var(--ui-text-primary) }
@media (prefers-reduced-transparency:no-preference) and (forced-colors:none) {
@supports (backdrop-filter:blur(1px)) {
  .materials .glass { backdrop-filter:blur(var(--blur)); background:color-mix(in srgb,var(--ui-bg-surface) var(--opacity),transparent) }
}
}
@media (max-width:639px) {
  .lab { gap:.5rem }
  .stage { min-height:9.5rem }
}
summary { cursor:pointer; color:var(--ui-brand); padding-block:.5rem }
p,code { color:var(--ui-text-secondary); font-size:.85rem }
pre,code { display:block; white-space:pre-wrap; user-select:text; overflow-wrap:anywhere }
pre { max-height:28dvh; overflow:auto; font-size:.8rem; padding:.8rem; background:var(--ui-bg-subtle) }
</style>
