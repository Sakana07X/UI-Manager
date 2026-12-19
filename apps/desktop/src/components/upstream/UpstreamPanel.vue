<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue'
import { lang, t } from '../../preferences'
import ToolIcon from '../ToolIcon.vue'
import type { Selection } from '../../library/showcase/BuiltinCatalog'
import { groups, previews, source, entryDetails } from './registry'
import notices from './NOTICES.txt?raw'

const props = defineProps<{ initial?: 'Combobox'; selection:Selection; disabled:boolean }>()
const emit=defineEmits<{ back:[] }>()
const explorer=ref<HTMLElement>()
const active = ref(true)
onDeactivated(() => { active.value = false })
onActivated(() => { active.value = true })
onMounted(()=>{
  if(props.initial==='Combobox') explorer.value?.querySelector<HTMLInputElement>('[role="combobox"]')?.focus()
})
function escape(e:KeyboardEvent){
  // Give open overlays the first Escape, including content portalled outside the preview.
  if (!props.initial || e.defaultPrevented || e.isComposing || e.repeat) return
  const preview = explorer.value?.querySelector('[data-component-preview]')
  if (selected.value.name!=='Accordion' && preview?.querySelector('[aria-expanded=true],[data-state=open],[data-state=instant-open],[data-state=delayed-open]')) return
  e.preventDefault()
  e.stopPropagation()
  emit('back')
}
const group = ref<keyof typeof groups>(props.initial ? 'forms' : 'overlays')
const query = ref('')
const matches = computed(() => previews.filter(entry => query.value.trim()
  ? entry.search.includes(query.value.trim().toLowerCase())
  : entry.group===group.value))
const selected = shallowRef(matches.value[0]!)
watch(matches, rows => {
  if (rows.length && !rows.includes(selected.value)) selected.value = rows[0]!
}, {flush:'sync'})
function filter(id:keyof typeof groups) {
  query.value = ''
  group.value = id
}
const details = computed(() => entryDetails(selected.value))
const handoff = computed(() => [
  t('请先评估这个组件是否适合当前页面，说明兼容性、替代选项和取舍，等我确认后再改代码或安装依赖。',
    'Assess fit, compatibility and alternatives for the current page. Wait for my confirmation before editing code or installing dependencies.'),
  selected.value.name + ' · ' + selected.value.item.sourceName + ' · ' + source.peer + ' · ' + source.author + ' · ' + selected.value.item.license,
  t('组件本身不含主题，沿用项目样式，保留键盘操作和减少动态效果选项。','Use the project theme for these unstyled primitives. Preserve keyboard support and reduced motion.'),
  details.value.url, details.value.keyboard, source.licenseUrl,
].filter(Boolean).join('\n'))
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
    <div class="filters">
      <div class="categories" role="group" :aria-label="t('组件分类','Component categories')">
        <button v-for="(label,id) in groups" :key="label.en" type="button" :data-upstream-group="id"
          :aria-pressed="!query.trim() && group===id" @click="filter(id)">
          {{ label[lang] }} · {{ previews.filter(entry=>entry.group===id).length }}
        </button>
      </div>
      <input v-model="query" type="search" data-upstream-search :aria-label="t('搜索全部组件','Search all components')"
        :placeholder="t('搜索全部 20 个组件','Search all 20 components')">
    </div>
    <p v-if="!matches.length" role="status">{{ t('没有匹配的组件，请尝试其他名称。','No components found. Try another name.') }}</p>
    <div class="choices" role="group" :aria-label="t('选择上游组件','Choose a component')">
      <button v-for="entry in matches" :key="entry.name" type="button"
        :data-upstream-select="entry.name" :aria-pressed="entry===selected" @click="selected=entry">
        {{ entry.title[lang] }}
      </button>
    </div>
    <article v-if="matches.length" :key="selected.name + lang" :data-upstream-detail="selected.name" aria-labelledby="primitive-title">
      <div class="headline">
        <div>
          <small v-if="selected.group==='patterns'">UI-Manager · {{ selected.name }}</small>
          <small v-else>{{ source.name }} {{ source.version }} · {{ selected.name }}</small>
          <h2 id="primitive-title">{{ selected.title[lang] }}</h2>
        </div>
        <div class="actions">
          <button type="button" data-copy-handoff class="copy" @click="copy('handoff')">
            <ToolIcon name="copy" size="1rem" />{{ t('复制给开发助手','Copy brief') }}
          </button>
          <button type="button" data-upstream-kit class="copy" :aria-pressed="selection.has(selected.item.id)"
            @click="selection.toggle(selected.item)">{{ selection.label(selected.item.id) }}</button>
        </div>
      </div>
      <div class="stage">
        <div class="preview" data-component-preview>
          <component v-if="active" :is="selected.view" :english="lang==='en'"
            v-bind="['Dialog','Accordion'].includes(selected.name) ? {disabled} : {}" />
        </div>
        <aside>
          <h3>{{ t('交互与无障碍','Interaction & accessibility') }}</h3>
          <ul>
            <li>{{ selected.hint[lang] }}</li>
            <li v-for="rule in selected.rules" :key="rule.id" :data-reka-rule="rule.id">
              <strong v-if="['reka-ui-menubar','reka-ui-navigation-menu'].includes(rule.id)">{{ rule.title[lang] }} · </strong>
              {{ rule.recommendation[lang] }}
            </li>
          </ul>
        </aside>
      </div>
      <p class="status" role="status" aria-live="polite">{{ copyResult==='code' ? t('已复制 Vue 文件和许可声明。','Vue file and license copied.') :
        copyResult==='handoff' ? t('已复制组件信息，未发送给外部客户端。','Component brief copied. Nothing was sent.') :
        copyResult==='failed' ? t('无法访问剪贴板，请手动选择下方文本。','Clipboard unavailable. Select the text below manually.') : '' }}</p>
      <details data-component-usage>
        <summary>{{ t('查看与复制 Vue 3 源码','View & copy Vue 3 code') }} <span>{{ source.peer }}</span></summary>
        <div class="snippet-head">
          <code>{{ selected.name }}{{ selected.group==='patterns' ? '' : 'Preview' }}.vue</code>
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
        <p v-if="selected.group==='patterns'">{{ t('UI-Manager 组合示例（Apache-2.0），筛选框使用 Reka UI Label。','UI-Manager pattern (Apache-2.0) with Reka UI Label for the filter.') }}</p>
        <p v-else>{{ t('示例使用本地 Reka UI 和工作台配色。','Examples use local Reka UI and workbench colors.') }}</p>
        <dl>
          <dt>{{ t('组件来源','Component source') }}</dt><dd>{{ details.url }}</dd>
          <template v-if="selected.rules.length"><dt>{{ t('键盘操作','Keyboard interaction') }}</dt><dd>{{ details.keyboard }}</dd></template>
          <dt>{{ selected.group==='patterns' ? t('Reka UI 依赖许可','Reka UI dependency license') : t('示例许可','Example license') }}</dt>
          <dd>{{ source.licenseUrl }}</dd>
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
.explorer { line-height:1.55; min-width:0; border-top:1px solid var(--rule); padding:1rem 0; overflow-wrap:anywhere }
.filters,.categories,.choices,.headline,.snippet-head,.actions,.copy,[data-upstream-back] { display:flex; align-items:center; flex-wrap:wrap; gap:.45rem }
.filters,.headline,.snippet-head { justify-content:space-between }
.filters { gap:.75rem }
.categories { gap:.25rem }
button,input { color:inherit; font:inherit; font-size:.875rem; background:transparent; border:1px solid transparent; border-radius:var(--ui-control-radius); min-block-size:2.5rem; padding:.5rem .8rem }
button { cursor:pointer }
input,.copy { border-color:var(--ui-border-default); background:var(--ui-bg-surface) }
input { width:min(100%,16rem) }
button:hover { background:var(--ui-bg-subtle) }
button:focus-visible,input:focus-visible { outline:2px solid var(--ui-brand); outline-offset:2px }
.categories button { font-weight:600 }
.categories [aria-pressed=true],[data-upstream-back] { background:var(--accent-wash); color:var(--ui-brand) }
[data-upstream-back] { margin-bottom:.65rem }
.choices { padding:.65rem 0; gap:.3rem }
.choices button { border-radius:2rem; min-height:2.2rem; padding:.35rem .85rem }
.choices [aria-pressed=true],.actions [aria-pressed=true] { color:var(--ui-text-inverse); background:var(--ui-brand) }
article { border-top:1px solid var(--rule) }
.headline { padding:1rem 0 }
small,summary span,p,dt,dd { color:var(--ui-text-secondary); font-size:.825rem }
.headline h2 { font-size:1.35rem; letter-spacing:-.025em }
.copy { color:var(--ui-brand); font-weight:600; font-size:.85rem }
.stage { display:grid; grid-template-columns:minmax(0,1.6fr) minmax(16rem,1fr); border:1px solid var(--rule); border-radius:.85rem; margin-bottom:1rem; background:var(--ui-bg-surface) }
.preview { display:grid; grid-template-columns:minmax(0,1fr); place-items:center; container-type:inline-size; padding:clamp(1rem,3cqi,2rem); min-block-size:15rem; border-radius:.85rem 0 0 .85rem;
  background:radial-gradient(color-mix(in srgb,var(--ui-brand) 13%,transparent) .8px,transparent 1px) 0 0 / 16px 16px,var(--ui-bg-subtle) }
aside { align-self:center; padding:clamp(1rem,2.5cqi,2rem) }
h3 { font-size:1rem }
ul { margin:.6rem 0 0; padding-left:1.2rem; color:var(--ui-text-secondary); font-size:.9rem; line-height:1.7 }
li + li { margin-top:.4rem }
li::marker { color:var(--ui-brand) }
.status:not(:empty) { color:var(--ui-brand); margin-bottom:.7rem }
details { border-block-start:1px solid var(--rule) }
summary { font-weight:600; padding:.9rem 0 }
summary span { margin-inline-start:.45rem }
.snippet-head { margin-bottom:.5rem }
pre,dd { font-family:var(--ui-mono); line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; font-weight:400; user-select:text }
pre { margin:.6rem 0 1rem; padding:.9rem; background:var(--ui-bg-subtle); border-radius:.55rem; font-size:.8rem; max-block-size:50dvh; overflow:auto }
dd { display:block; margin:0; user-select:all }
dt { margin-top:.8rem; font-weight:600 }
@container (width < 46rem) {
  .stage { display:block }
  .preview { min-block-size:11rem; border-radius:.85rem .85rem 0 0 }
  input { width:100% }
  .categories { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); width:100% }
  button,.choices button,.copy { padding:.45rem .55rem; font-size:.825rem }
  .actions { gap:.35rem }
}
@media (forced-colors:active) { [aria-pressed=true] { outline:2px solid Highlight; outline-offset:-2px } }
</style>
