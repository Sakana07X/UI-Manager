<script setup lang="ts">
import { computed, inject, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { UiButton, UiToggle, UiButtonGroup } from '@ui-manager/components'
import { lang, t } from '../../preferences'
import { sources, licenseLink } from '../../components/references'
import { useCopy, selection } from '../kit/useDesignKit'
import type { DesignKitApi } from '../kit/types'
import { injectPlayground } from './usePlayground'
import { byWidgetId } from '../../components/upstream/widgets/registry'
import { widgetExport, settings, materialExport, motionExport, materialSettings, materialTokens, widgetConfig, type Spec } from './settings'
import PlaygroundControls from './PlaygroundControls.vue'
import MaterialStage from './MaterialStage.vue'
import materialSource from './MaterialStage.vue?raw'
import PlayableWidget from './PlayableWidget.vue'
import widgetSource from './PlayableWidget.vue?raw'
import widgetCss from './index.css?raw'

const { close, blocked, reduced } = injectPlayground()
const props = defineProps<{ spec:Spec }>()
const entry = computed(() => props.spec.entry)
const kind = computed(() => props.spec.kind)
const origin = computed(() => sources.get(entry.value.sourceId)!)
const widget = computed(() => kind.value==='widget' ? byWidgetId.get(entry.value.id) : undefined)
const dialog = ref<HTMLDialogElement>()
const nativeDismiss = typeof HTMLDialogElement!=='undefined' && 'closedBy' in HTMLDialogElement.prototype
function outside(event:MouseEvent) {
  const node = dialog.value
  if (!node || event.target!==node) return false
  const {left,right,top,bottom} = node.getBoundingClientRect()
  return event.clientX<left || event.clientX>=right || event.clientY<top || event.clientY>=bottom
}
let pressedOutside = false
const backdrop = nativeDismiss ? {} : {
  pointerdown(event:PointerEvent) { pressedOutside = outside(event) },
  pointercancel() { pressedOutside = false },
  click(event:MouseEvent) {
    if (pressedOutside && outside(event)) dialog.value?.close()
    pressedOutside = false
  },
}
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
const board = ref('light')
const speed = ref('1')
const still = ref(false)
const motion = computed(() => reactive(settings(entry.value,kind.value==='widget')))
const material = computed(() => props.spec.kind==='material'
  ? reactive({ ...(props.spec.material ?? materialSettings(entry.value)) }) : undefined)
const frozen = computed(() => blocked.value || still.value || motion.value.easing==='none')
const duration = computed(() => frozen.value ? 0 : Math.round(motion.value.duration/Number(speed.value)))
const config = computed(() => widgetConfig(motion.value,duration.value,lang.value==='en'))
const output = computed(() => material.value
  ? materialExport(origin.value,material.value,board.value,lang.value==='en',materialSource)
  : widget.value ? widgetExport(widget.value,config.value)
  : motionExport(origin.value,config.value,widgetSource,widgetCss))
const kit = inject<DesignKitApi>('design-kit-api')!
const rejected = ref(false)
function toggleKit() {
  const before = kit.has(entry.value.id)
  kit.toggle(selection(entry.value,output.value.tokens))
  rejected.value = before===kit.has(entry.value.id)
}
const { copy, copied, fallback, reset } = useCopy()
const manual = ref<HTMLElement>()
watch(fallback, () => manual.value?.focus(), { flush:'post' })
watch([output,lang],reset,{ flush:'sync' })
</script>

<template>
  <dialog ref="dialog" data-live-playground :data-kind="kind" aria-labelledby="lab-title"
    :closedby="nativeDismiss?'any':undefined" v-on="backdrop" @close="close">
    <header class="row">
      <div>
        <small>{{ t('交互体验台','Live playground') }}</small>
        <h2 id="lab-title">{{ entry.title[lang] }}</h2>
      </div>
      <UiButton variant="quiet" :aria-label="t('关闭体验台','Close playground')" @click="dialog?.close()">✕</UiButton>
    </header>
    <div class="split">
      <div class="preview">
        <UiButtonGroup v-model="board" data-board :label="t('底板','Backdrop')" :options="[
          {value:'light',label:t('浅色底板','Light board')},{value:'dark',label:t('深色底板','Dark board')}]" />
        <div v-if="kind!=='material'" class="row">
          <UiButtonGroup v-model="speed" data-speed :label="t('速度','Speed')" :options="[
            {value:'1',label:t('正常 1x','Normal 1x')},{value:'0.3',label:t('慢放 0.3x','Slow 0.3x')}]" />
          <UiToggle :model-value="blocked || still" @update:model-value="still=$event" data-static-toggle
            :disabled="blocked" :label="t('静态对照','Static')" />
        </div>
        <div class="stage" :data-board-color="board" :data-duration-ms="duration">
          <MaterialStage v-if="material" :category="material.category" :variant="material.variant"
            :english="lang==='en'" :style="materialTokens(material)" />
          <component v-else-if="widget" :is="widget.view" :config="config" />
          <PlayableWidget v-else :config="config" :key="motion.kind" />
        </div>
        <p v-if="kind!=='material'" role="status">
          {{ duration }} ms · {{ frozen?t('静态对照','Static'):motion.easing }}
          <strong v-if="blocked">{{ reduced?t('系统已减弱动效','Reduced motion is on'):t('当前项目未启用动效','Project motion is off') }}</strong>
        </p>
      </div>
      <div class="tuning">
        <PlaygroundControls :key="entry.id+kind" :kind="kind" :motion="motion" :material="material" />
        <div class="exports">
          <UiButton data-copy-vue @click="copy(output.vue,'vue')">{{ t('复制 Vue 3','Copy Vue 3') }}</UiButton>
          <UiButton data-copy-css variant="secondary" @click="copy(output.css,'css')">{{ t('复制 CSS','Copy CSS') }}</UiButton>
          <UiButton data-toggle-kit variant="quiet" :aria-pressed="kit.has(entry.id)" @click="toggleKit">
            {{ kit.has(entry.id)?t('移出灵感清单','Remove from kit'):t('加入灵感清单','Add to kit') }}
          </UiButton>
        </div>
        <p role="status" v-if="rejected">{{ t('未能更新，请检查项目灵感清单提示。','Check the kit tray for details on the failed update.') }}</p>
        <p role="status" v-if="copied || fallback">{{ copied?t('已复制 ','Copied ')+copied.toUpperCase():t('请手动复制下方代码','Copy the code below manually') }}</p>
        <pre v-if="fallback" ref="manual" tabindex="0">{{ fallback==='css'?output.css:output.vue }}</pre>
        <details data-playground-origin>
          <summary>{{ origin.name }} · {{ origin.license }} · {{ t('署名与出处','Credits') }}</summary>
          <template v-if="widget"><code>{{ widget.credit }}</code></template>
          <template v-else>
            <p>{{ origin.author }} · {{ origin.version }}</p>
            <code>{{ entry.url }}</code><code>{{ licenseLink(origin) }}</code>
          </template>
          <p v-if="kind==='motion'">{{ entry.timing ? Object.values(entry.timing).join(' · ') : t('示例参数','Example settings') }}</p>
          <p v-if="kind==='motion'">{{ t('区间取中值，多段取首段。超出范围或不支持的曲线使用近似值。','Uses midpoints or first steps. Out-of-range values and unsupported curves are approximated.') }}</p>
        </details>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  margin:auto; padding:0; width:min(92vw,960px); max-width:none; max-height:min(90dvh,760px);
  border:1px solid var(--rule); border-radius:var(--panel-radius); box-shadow:var(--shadow-float);
  background:var(--paper); color:var(--ui-text-primary); overflow:hidden; font-size:.9rem;
}
dialog[open] { display:flex; flex-direction:column }
dialog::backdrop { background:color-mix(in srgb,var(--shade) 56%,transparent) }
header { padding:1rem 1.4rem; border-bottom:1px solid var(--rule) }
header div { flex:1; min-width:0; overflow-wrap:anywhere }
small { color:var(--ui-text-secondary) }
h2 { font-size:1.1rem }
.split { display:grid; grid-template-columns:minmax(0,3fr) minmax(0,2fr); min-height:0 }
.preview,.tuning {
  display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; padding:1.35rem;
  overflow:auto; overscroll-behavior:contain; align-content:start;
}
.preview { background:var(--wash); grid-template-rows:auto 1fr; align-content:stretch }
[data-kind]:not([data-kind=material]) .preview { grid-template-rows:auto auto 1fr auto }
.preview > :first-child { justify-self:start }
.tuning { border-inline-start:1px solid var(--rule); overflow-wrap:anywhere }
.exports { display:grid; grid-template-columns:repeat(2,1fr); gap:.5rem; border-top:1px solid var(--rule); padding-top:1rem }
.exports > :last-child { grid-column:1/-1 }
.row { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem; justify-content:space-between }
.stage {
  color-scheme:light; --sample-sheet:Canvas; --sample-ink:CanvasText;
  --sample-accent:color-mix(in srgb,CanvasText 58%,var(--ui-brand));
  display:grid; grid-template-columns:minmax(0,1fr); place-items:center; min-height:22rem;
  background:radial-gradient(color-mix(in srgb,CanvasText 12%,transparent) 1px,transparent 1px) 0 0/14px 14px,
    color-mix(in srgb,Canvas 94%,var(--ui-brand));
  border-radius:var(--ui-control-radius); border:1px solid var(--rule); overflow:clip;
}
.stage :deep([data-demo=brave-emu]) { padding-block:1.5rem }
[data-board-color=dark] { color-scheme:dark }
@media (width < 900px) {
  .split { grid-template-columns:minmax(0,1fr); overflow:auto; overscroll-behavior:contain }
  .preview,.tuning { overflow:visible; padding:1rem }
  .tuning { border-inline-start:0; border-top:1px solid var(--rule) }
  .stage { min-height:17rem }
  header { padding:.7rem 1rem }
}
summary { cursor:pointer; color:var(--ui-brand); padding-block:.5rem }
p,code { color:var(--ui-text-secondary); font-size:.85rem }
pre,code { display:block; white-space:pre-wrap; user-select:text; overflow-wrap:anywhere }
pre { max-height:28dvh; overflow:auto; font-size:.8rem; padding:.8rem; background:var(--ui-bg-subtle) }
</style>
