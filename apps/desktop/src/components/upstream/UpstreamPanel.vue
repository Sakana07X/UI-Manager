<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { lang, t } from '../../preferences'
import ToolIcon from '../ToolIcon.vue'
import { previews, source, entryDetails } from './registry'
import notices from './NOTICES.txt?raw'

const props = defineProps<{ initial?: typeof previews[number]['name'] }>()
const emit=defineEmits<{ back:[] }>()
const explorer=ref<HTMLElement>()
onMounted(()=>{
  if(props.initial==='Combobox') explorer.value?.querySelector<HTMLInputElement>('[role="combobox"]')?.focus()
})
function escape(e:KeyboardEvent){
  // Reka dismisses its portalled list at the window. Leave the first Escape
  // untouched so closing the list cannot also leave the component preview.
  if(!props.initial || e.defaultPrevented || e.isComposing || e.repeat ||
    explorer.value?.querySelector('[role="combobox"][aria-expanded="true"]'))return
  e.preventDefault()
  e.stopPropagation()
  emit('back')
}
const selected = shallowRef(previews.find(entry => entry.name === props.initial) ?? previews[2])
const details = computed(() => entryDetails(selected.value))
const handoff = computed(() => [
  t('请先评估这个组件是否适合当前页面，说明兼容性、替代选项和取舍，等我确认后再改代码或安装依赖。',
    'Assess fit, compatibility and alternatives for the current page. Wait for my confirmation before editing code or installing dependencies.'),
  selected.value.name + ' · ' + source.dependency + ' · ' + source.peer + ' · ' + source.author + ' · ' + source.license,
  t('组件本身不含主题，沿用项目样式，保留键盘操作和减少动态效果选项。','Use the project theme for these unstyled primitives. Preserve keyboard support and reduced motion.'),
  details.value.url, details.value.keyboard, source.licenseUrl,
].join('\n'))
const copyResult = ref<'code' | 'handoff' | 'failed' | ''>('')
const shown = ref<HTMLDetailsElement>()
let serial = 0
watch([selected,lang], () => { serial++; copyResult.value='' }, {flush:'sync'})
async function copy(kind: 'code' | 'handoff') {
  const current=++serial
  const value = kind==='code' ? details.value.code : handoff.value
  try {
    await navigator.clipboard.writeText(value)
    if(serial===current) copyResult.value=kind
  } catch {
    if(serial !== current) return
    copyResult.value='failed'
    if(kind==='handoff' && shown.value) shown.value.open=true
  }
}
</script>

<template>
  <div class="explorer" ref="explorer" data-upstream @keydown.esc="escape">
    <button v-if="initial" type="button" data-upstream-back @click="emit('back')">
      <ToolIcon name="arrow-left" size="1rem" />{{ t('返回设计参考','Back to reference') }}
    </button>
    <div class="choices" role="group" :aria-label="t('选择上游组件','Choose a component')">
      <div class="provider"><strong>{{ source.name }}</strong><span>{{ source.version }}</span></div>
      <button v-for="entry in previews" :key="entry.name" type="button"
        :data-upstream-select="entry.name" :aria-pressed="entry===selected" @click="selected=entry">
        <strong>{{ entry.title[lang] }}</strong>
        <span>{{ lang==='zh' ? entry.name : entry.kind.en }}</span>
      </button>
    </div>
    <article :key="selected.name + lang" :data-upstream-detail="selected.name" aria-labelledby="primitive-title">
      <div class="headline">
        <h2 id="primitive-title">{{ selected.title[lang] }}</h2>
        <button type="button" data-copy-handoff class="copy" @click="copy('handoff')">
          <ToolIcon name="copy" size="1rem" />{{ t('复制给开发助手','Copy for agent') }}
        </button>
      </div>
      <p class="hint">{{ selected.hint[lang] }}</p>
      <div class="preview" data-component-preview>
        <component :is="selected.view" :english="lang==='en'" />
      </div>
      <p class="scope">{{ t('使用上游 Vue 组件和工作台主题预览，不会修改项目或安装依赖。','Live Vue preview in the workbench theme. No project changes or dependency installs.') }}</p>
      <p class="status" role="status" aria-live="polite">{{ copyResult==='code' ? t('已复制 Vue 文件和许可声明。','Vue file and license copied.') :
        copyResult==='handoff' ? t('已复制组件信息，未发送给外部客户端。','Component brief copied. Nothing was sent.') :
        copyResult==='failed' ? t('无法访问剪贴板，请手动选择下方文本。','Clipboard unavailable. Select the text below manually.') : '' }}</p>
      <details data-component-usage>
        <summary>{{ t('Vue 用法','Vue usage') }} <span>{{ source.peer }}</span></summary>
        <div class="snippet-head">
          <code>{{ selected.name }}Preview.vue</code>
          <button type="button" data-copy-code class="copy" @click="copy('code')"><ToolIcon name="code" size="1rem" />{{ t('复制代码','Copy code') }}</button>
        </div>
        <p>{{ t('依赖','Requires') }} {{ source.dependency }} · {{ t('传入 english 属性切换为英文。','Pass the english prop for English labels.') }}</p>
        <pre tabindex="0" data-upstream-code>{{ details.code }}</pre>
      </details>
      <details ref="shown" data-component-handoff>
        <summary>{{ t('交接内容','Agent brief') }}</summary>
        <pre tabindex="0">{{ handoff }}</pre>
      </details>
      <details data-component-origin>
        <summary>{{ t('来源与许可','Source and license') }} <span>{{ source.author }} · {{ source.license }}</span></summary>
        <p>{{ t('改编自官方示例，精简内容，加入双语、工作台配色和减少动态效果支持。示例样式不是上游默认主题。',
          'Adapted from the official examples with shorter text, localization, workbench colors and reduced motion. Styling is not an upstream preset.') }}</p>
        <dl>
          <dt>{{ t('上游示例','Upstream example') }}</dt><dd>{{ details.url }}</dd>
          <dt>{{ t('键盘操作','Keyboard interaction') }}</dt><dd>{{ details.keyboard }}</dd>
          <dt>{{ t('示例许可','Example license') }}</dt><dd>{{ source.licenseUrl }}</dd>
        </dl>
        <pre tabindex="0">{{ source.demoLicense }}</pre>
        <details><summary>{{ t('组件及依赖声明','Component and dependency notices') }}</summary>
          <pre tabindex="0" data-component-notices>{{ notices }}</pre>
        </details>
      </details>
    </article>
  </div>
</template>

<style scoped>
.explorer { display:grid; grid-template-columns:clamp(12rem,24cqi,17.5rem) minmax(0,1fr); border-top:1px solid var(--rule); line-height:1.55 }
[data-upstream-back] { grid-column:1/-1; justify-self:start; display:flex; align-items:center; gap:.4rem; margin-top:.7rem; color:var(--ui-brand); background:var(--accent-wash); font-weight:600 }
.choices { padding:1rem 1rem 0 0; border-inline-end:1px solid var(--rule); display:grid; align-content:start; gap:.35rem }
.provider,.headline,.snippet-head,.copy { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem }
.provider,.headline,.snippet-head { justify-content:space-between }
.provider { padding:.35rem .7rem .65rem }
.provider span,summary span,.choices button span { font-size:.8rem; color:var(--ui-text-secondary); font-weight:400 }
button { background:transparent; border:0; border-radius:var(--ui-control-radius); text-align:start; min-block-size:2.5rem; padding:.5rem .8rem }
.choices button { display:grid; gap:.1rem; border-inline-start:3px solid transparent }
.choices button:hover,.choices button:active,.choices button:focus-visible,.copy:hover,.copy:focus-visible,.copy:active { background:var(--ui-bg-subtle) }
.choices button[aria-pressed=true] { color:var(--ui-brand); border-color:var(--ui-brand); background:var(--accent-wash) }
article { padding:1.3rem 0 1rem clamp(1rem,3cqi,2.5rem); min-inline-size:0 }
.headline h2 { font-size:clamp(1.2rem,3cqi,1.55rem); letter-spacing:-.025em }
.copy { color:var(--ui-brand); font-weight:600; font-size:.85rem; border:1px solid var(--ui-border-subtle); background:var(--ui-bg-surface) }
.preview { display:grid; grid-template-columns:minmax(0,1fr); place-items:center; margin:1.25rem 0 .7rem; padding:clamp(1rem,4cqi,3rem) 1rem; min-block-size:17rem; background:var(--accent-wash); border:1px solid var(--rule); border-radius:.85rem }
p,dt,dd { color:var(--ui-text-secondary); font-size:.85rem }
.hint { font-size:.925rem }
.scope { margin-bottom:1.2rem }
.status:not(:empty) { color:var(--ui-brand); margin-bottom:.7rem }
details { border-block-start:1px solid var(--rule) }
summary { font-weight:600; padding:.9rem 0 }
summary span { margin-inline-start:.45rem }
.snippet-head { margin-bottom:.5rem }
pre,dd { font-family:var(--ui-mono); line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; font-weight:400; user-select:text }
pre { margin:.6rem 0 1rem; padding:.9rem; background:var(--ui-bg-subtle); border-radius:.55rem; font-size:.8rem; max-block-size:50dvh; overflow:auto }
dd { display:block; margin:0; user-select:all }
dt { margin-top:.8rem; font-weight:600 }
@container (width < 42rem) {
  .explorer { display:block }
  .choices { grid-template-columns:repeat(3,minmax(0,1fr)); padding:.5rem 0; border:0 }
  .provider { grid-column:1 / -1; padding:.4rem .2rem }
  .choices button { padding:.55rem .2rem; border:0; border-bottom:3px solid transparent; text-align:center; align-content:center; font-size:.85rem }
  .choices button span { font-size:.73rem }
  article { padding:.7rem 0 }
  .preview { min-block-size:12rem; margin:1rem 0 .65rem; padding:.8rem }
  .copy { padding:.5rem; font-size:.8rem }
}
@media (forced-colors:active) { .choices button[aria-pressed=true] { outline:2px solid Highlight; outline-offset:-2px } }
</style>
