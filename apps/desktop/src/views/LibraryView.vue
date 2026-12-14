<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { project, dirty, referenceVisit, requestedScenario, context as pageContext } from '../host'
import MotionCompare from '../components/MotionCompare.vue'
import { byId, catalog, sources, licenseLink } from '../components/references'
import SourcePattern from '../components/SourcePattern.vue'
import LibraryLayout from '../ui-gen/library.layout.vue'
import UpstreamPanel from '../components/upstream/UpstreamPanel.vue'
import IconLab from '../components/IconLab.vue'
import ToolIcon from '../components/ToolIcon.vue'
import { t, lang } from '../preferences'

const openPrivate = inject<() => void>('open-private-library')
const panel = ref<'design' | 'components' | 'motion' | 'icons'>('design')
const motionOrigin=ref('')
const tryMotion=ref<HTMLButtonElement>()
function compareMotion(id:string){
  motionOrigin.value=id
  panel.value='motion'
}
async function returnMotion(){
  panel.value='design'
  motionOrigin.value=''
  await nextTick()
  tryMotion.value?.focus()
}
const preferred = ref<'Combobox' | undefined>()
const tryCombobox=ref<HTMLButtonElement>()
async function returnComponent(){
  panel.value='design'
  preferred.value=undefined
  await nextTick()
  tryCombobox.value?.focus()
}
const owner = project.value?.id
const visit = owner && referenceVisit.value?.projectId===owner ? referenceVisit.value : undefined
// Seed filters before installing their reset watchers.
const source = ref(visit?.source ?? '')
const category = ref(visit?.category ?? '')
const search = ref(visit?.search ?? '')
const chosen = ref(visit?.chosen ?? '')
const limit = ref(visit?.limit ?? 30)
const input = ref<HTMLInputElement>()
const results = ref<HTMLElement>()
const detail = ref<HTMLElement>()
const topics = new Map(catalog.topics.map(item=>[item.id,item.title]))
function topic(key:string){
  const value=topics.get(key)?.[lang.value]
  const duplicated=value && catalog.topics.some(item=>item.id!==key && item.title[lang.value]===value)
  return duplicated && key.startsWith('ux-')?'UX · '+value:value
}
const indexed = catalog.entries.map(entry => {
  const text = [entry.id, entry.sourceKey, entry.sourceCategory, sources.get(entry.sourceId)?.name,
    sources.get(entry.sourceId)?.author,...Object.values(entry.timing??{}),topics.get(entry.topicId)?.zh,topics.get(entry.topicId)?.en,
    ...entry.tags, ...[entry.sourceCategoryLabel,entry.title,entry.when,entry.recommendation,entry.counterexample,...(entry.sections??[])]
      .flatMap(field=>[field?.zh,field?.en])].join(' ').toLowerCase()
  return {entry,text}
})
const pool = computed(() => indexed.filter(({entry}) => !source.value || source.value === entry.sourceId))
const categories = computed(() => {
  const names = new Map<string,string>()
  for (const {entry} of pool.value) {
    const key=source.value+':'+entry.topicId
    if (!names.has(key)) names.set(key, (topic(entry.topicId)??entry.sourceCategoryLabel[lang.value]))
  }
  return Array.from(names, ([id,label]) => ({id,label}))
})
const matches = computed(() => {
  const words=search.value.trim().toLowerCase().split(/\s+/)
  return pool.value.filter(({entry,text}) =>
    (!category.value || category.value===source.value+':'+entry.topicId) && words.every(word=>text.includes(word)))
})
const rows = computed(() => matches.value.slice(0,limit.value))
// Related references are a drill-down, not a new search. Preserve the
// selected hit, visible page of results, scroll position and every filter.
const selectedHit=computed(()=>rows.value.find(({entry})=>entry.id===chosen.value)?.entry??rows.value[0]?.entry)
const trail=ref<string[]>(visit?.trail.slice() ?? [])
const active=computed(()=>byId.get(trail.value.at(-1)??'')??selectedHit.value)
const previous=computed(()=>byId.get(trail.value.at(-2)??''))
// Only a direct layout → linked scenario visit can supply a structure to compare.
const fromLayout=computed(()=>{
  const layout=previous.value, scene=active.value
  if(layout?.kind==='layout' && layout.sections?.length && scene?.kind==='scenario' &&
    layout.appliesTo?.includes(scene.id))return layout
})
const origin = computed(() => active.value && sources.get(active.value.sourceId))
const mobileDetail = ref(visit?.reading ?? false)
onMounted(()=>{
  if(visit && results.value)results.value.scrollTop=visit.scrollTop
})
onBeforeUnmount(()=>{
  const current=project.value
  if(!owner || current?.id!==owner || !current.ready || current.readOnly)return
  referenceVisit.value={
    projectId:owner, source:source.value, category:category.value, search:search.value,
    chosen:chosen.value, limit:limit.value, trail:trail.value.slice(), reading:mobileDetail.value,
    scrollTop:results.value?.scrollTop ?? 0,
  }
})
const sequence=computed(()=>active.value?.sections?.map(item=>item[lang.value]))
const related=computed(()=>{
  const item=active.value
  if(!item)return []
  return catalog.entries.filter(other=>item.appliesTo?.includes(other.id) || other.appliesTo?.includes(item.id))
})
function follow(id:string){
  if(!active.value || !related.value.some(item=>item.id===id))return
  // A link is a new visit, even to the same scenario via another layout.
  // Keep adjacent visits together: trimming must not invent a previous layout.
  if(!trail.value.length)trail.value.push(active.value.id)
  trail.value.push(id)
  if(trail.value.length>catalog.entries.length)trail.value.shift()
  void focusDetail()
}
async function returnReference(){
  if(trail.value.length<2)return back()
  const id=trail.value.pop()
  await nextTick()
  const links=detail.value?.querySelectorAll<HTMLButtonElement>('[data-design-related]')
  const link=Array.from(links??[]).find(entry=>entry.dataset.designRelated===id)
  if(link)link.focus()
  else await focusDetail()
}
watch(source,()=>{ category.value='' },{flush:'sync'})
watch([source,category,search],()=>{
  trail.value=[]
  chosen.value=''
  mobileDetail.value=false
  limit.value=30
  if(results.value) results.value.scrollTop=0
  detail.value?.querySelector('details')?.removeAttribute('open')
},{flush:'sync'})
function clear() {
  source.value=''
  category.value=''
  search.value=''
  input.value?.focus()
}
function select(id:string) {
  trail.value=[]
  chosen.value=id
  return focusDetail()
}
async function focusDetail(){
  mobileDetail.value=true
  await nextTick()
  const panel=detail.value
  if (panel) {
    panel.querySelector('details')?.removeAttribute('open')
    panel.focus({preventScroll:true})
    if (panel.querySelector('.back')?.getClientRects().length || panel.getBoundingClientRect().top<52 || panel.getBoundingClientRect().top>innerHeight/2)
      panel.scrollIntoView({block:'start'})
  }
}
async function back() {
  trail.value=[]
  mobileDetail.value=false
  await nextTick()
  results.value?.querySelector<HTMLButtonElement>('[aria-current=true]')?.focus()
}
async function more() {
  const first=rows.value.length
  limit.value+=30
  await nextTick()
  results.value?.querySelectorAll<HTMLButtonElement>('[data-design-entry]')[first]?.focus()
}
</script>

<template>
  <LibraryLayout>
    <template #knowledge-library>
      <section class="library" aria-labelledby="library-title">
        <header>
          <h1 id="library-title">{{ t('设计库','Design library') }}</h1>
          <div class="sections" role="group" :aria-label="t('浏览内容','Browse library')">
            <button type="button" data-library-panel="design" :aria-pressed="panel==='design'" @click="panel='design'">{{ t('设计参考','References') }}</button>
            <button type="button" data-library-panel="components" :aria-pressed="panel==='components'" @click="preferred=undefined; panel='components'">{{ t('上游组件','Upstream components') }}</button>
            <button type="button" data-library-panel="motion" :aria-pressed="panel==='motion'" @click="motionOrigin=''; panel='motion'">{{ t('动效对比','Compare motion') }}</button>
            <button type="button" data-library-panel="icons" :aria-pressed="panel==='icons'" @click="panel='icons'">{{ t('项目图标与 SVG','Project icons & SVG') }}</button>
            <button v-if="openPrivate" type="button" data-library-private aria-haspopup="dialog" @click="openPrivate">{{ t('私有库与收录','Private imports') }} <ToolIcon name="folder" size="1rem" /></button>
          </div>
        </header>
        <UpstreamPanel v-if="panel==='components'" :initial="preferred" @back="returnComponent" />
        <MotionCompare v-else-if="panel==='motion'" :key="project?.id" :disabled="pageContext?.motion==='none'" :initial="motionOrigin" @back="returnMotion" />
        <IconLab v-else-if="panel==='icons'" />
        <div v-else class="browser" :class="{ reading: mobileDetail }">
          <div class="filters">
            <label class="search">
              <ToolIcon name="search" size="1.1rem"/>
              <input v-model="search" ref="input" data-design-search type="search" maxlength="150"
                :aria-label="t('搜索设计参考','Search references')" :placeholder="t('搜索场景、原则或条目编号','Search scenarios, guidance or IDs')"
                @keydown.enter="matches.length===1 && active && select(active.id)">
            </label>
            <select v-model="source" data-design-source name="reference-source" :aria-label="t('资料来源','Source')">
              <optgroup :label="t('资料来源','Source')">
                <option value="">{{ t('全部来源','All sources') }}</option>
                <option v-for="item in catalog.sources" :key="item.id" :value="item.id">{{ item.name }}</option>
              </optgroup>
            </select>
            <select v-model="category" data-design-category name="reference-topic" :aria-label="t('参考主题','Reference topic')">
              <optgroup :label="t('参考主题','Reference topic')">
                <option value="">{{ t('全部主题','All topics') }}</option>
                <option v-for="item in categories" :key="item.id" :value="item.id">{{ item.label }}</option>
              </optgroup>
            </select>
          </div>
          <div class="summary">
            <span role="status">{{ matches.length }} {{ t('条参考','references') }}</span>
            <button type="button" :disabled="!source && !category && !search" @click="clear">{{ t('清除筛选','Clear filters') }}</button>
          </div>
          <div v-if="active && origin" class="split">
            <div ref="results" class="results" role="group" :aria-label="t('参考条目','References')">
              <button v-for="{entry} in rows" :key="entry.id" type="button" class="entry"
                :data-design-entry="entry.id" :aria-current="active.id===entry.id" @click="select(entry.id)">
                <span v-if="!source || !category"><template v-if="!category">{{ topic(entry.topicId) ?? entry.sourceCategoryLabel[lang] }}</template><span v-if="!source">{{ category ? '' : ' · ' }}{{ sources.get(entry.sourceId)?.name }}</span></span>
                <strong>{{ entry.title[lang] }}</strong>
              </button>
              <button v-if="rows.length<matches.length" type="button" class="more" @click="more">{{ t('显示更多','Show more') }} · {{ rows.length }}/{{matches.length}}</button>
            </div>
            <article ref="detail" tabindex="-1" :data-design-detail="active.id" aria-labelledby="reference-title" @keydown.esc.stop.prevent="returnReference">
              <button type="button" class="back" @click="back"><ToolIcon name="arrow-left" size="1rem" />{{ t('返回列表','Back to list') }}</button>
              <button v-if="previous" type="button" data-related-back @click="returnReference">
                <ToolIcon name="arrow-left" size="1rem" />{{t('返回：','Back to: ')}}{{previous.title[lang]}}
              </button>
              <div class="eyebrow">{{ origin.name }} <span>/</span> {{ topic(active.topicId) ?? active.sourceCategoryLabel[lang] }}</div>
              <h2 id="reference-title">{{ active.title[lang] }}</h2>
              <p v-if="active.kind!=='scenario' && active.when?.[lang] && (lang==='zh' || !active.timing)" class="scenario">{{ active.when[lang] }}</p>
              <RouterLink v-if="active.kind==='scenario' && project?.ready && !project.readOnly && !dirty" data-design-in-studio
                to="/studio" @click="requestedScenario={id:active.id,layoutId:fromLayout?.id}">
                {{fromLayout ? t('在项目中比较「'+fromLayout.title.zh+'」','Compare “'+fromLayout.title.en+'” in this project') : t('在当前项目中提炼方案','Design for this project')}}
                <ToolIcon name="arrow-right" size="1rem" />
              </RouterLink>
              <SourcePattern v-if="sequence?.length" :sections="sequence" :geometry="active.geometry" :motion="false" />
              <button v-if="active.sourceId==='reka-ui'" type="button" ref="tryCombobox" data-open-combobox @click="preferred='Combobox'; panel='components'">
                {{ t('试用组合框','Try the combobox') }} <ToolIcon name="arrow-right" size="1rem" />
              </button>
              <div class="guidance">
                <h3>{{ t('设计建议','Guidance') }}</h3>
                <p>{{ active.recommendation[lang] }}</p>
              </div>
              <SourcePattern v-if="active.kind==='motion'" :timing="active.timing" motion />
              <button v-if="['ui-moments-press-opacity','animation-handbook-press-scale','uiverse-galaxy-face-switch'].includes(active.id)"
                type="button" data-open-motion ref="tryMotion" @click="compareMotion(active.id)">{{ t('试用并比较动效','Try and compare motion') }} <ToolIcon name="arrow-right" size="1rem" /></button>
              <template v-if="active.design">
                <div class="swatches" v-if="active.palette" :aria-label="t('上游标注色值','Source colors')">
                  <div v-for="(hex,key) in active.palette.values" :key="active.id+':'+key">
                    <div :style="{backgroundColor:hex}"></div>
                    <span>{{({primary:t('主色','Primary'),secondary:t('次色','Secondary'),accent:t('强调','Accent'),background:t('背景','Surface'),foreground:t('前景','Text')})[key]}}</span>
                    <code>{{hex}}</code>
                  </div>
                </div>
                <p>{{ t('配色','Color') }} · {{ active.design.color[lang] }}</p>
                <p>{{ t('排版','Type') }} · {{ active.design.typography[lang] }}</p>
                <p>{{ t('交互','Interaction') }} · {{ active.design.effects[lang] }}</p>
              </template>
              <div v-if="active.counterexample?.[lang]" class="tradeoff">
                <h3>{{ t('取舍与限制','Trade-offs and limits') }}</h3>
                <p>{{ active.counterexample[lang] }}</p>
              </div>
              <section v-if="related.length" class="related">
                <h3>{{ active.kind==='scenario'?t('相关参考','Related guidance'):t('相关项目场景','Related scenarios') }}</h3>
                <button v-for="item in related" :key="item.id" :data-design-related="item.id" type="button"
                  @click="follow(item.id)">{{ item.title[lang] }}<ToolIcon name="arrow-right" size=".9rem" /></button>
              </section>
              <footer>
                <p v-if="active.appliesTo?.length===0" data-reference-only>{{ t('仅供查阅，未关联项目方案。','Reference only. Not linked to project proposals.') }}</p>
                <p>{{t('归类标签','Topic')}} · {{active.sourceCategoryLabel[lang]}}</p>
                <p data-design-source-key>{{ active.sourceCategory }} · {{ active.sourceKey }}</p>
                <p>{{ origin.name }} · {{ origin.version }} · {{ origin.license }}</p>
                <p data-design-author>{{ origin.author }}</p>
                <p>{{ t('本地选段与双语摘要，请以原文为准。','Selected excerpts summarized in Chinese and English. Consult the original for context.') }}</p>
                <details :key="active.id">
                  <summary>{{ t('查看出处与收录范围','Provenance and coverage') }}</summary>
                  <p>{{ origin.coverage[lang] }}</p>
                  <p v-if="origin.id==='reka-ui'" data-component-scope>{{ t('以上仅指参考资料。实际组件另见「上游组件」。','This scope applies to references only. See Upstream components for live examples.') }}</p>
                  <dl class="citations">
                    <div><dt>{{t('资料原文','Source')}}</dt><dd><code>{{ active.url }}</code></dd></div>
                    <div><dt>{{t('许可','License')}}</dt><dd><code data-design-license>{{licenseLink(origin)}}</code></dd></div>
                    <div v-if="active.palette"><dt>{{t('配色依据','Palette')}}</dt><dd><code>{{ active.palette.sourceKey }} · {{ active.palette.url }}</code></dd></div>
                  </dl>
                </details>
              </footer>
            </article>
          </div>
          <div v-else class="empty" data-design-empty>
            <h2>{{ catalog.entries.length ? t('没有匹配的参考','No matching references') : t('当前版本没有可用的设计参考','No references in this version') }}</h2>
            <p v-if="catalog.entries.length">{{ t('更换关键词，或清除筛选条件。','Try another search or clear the filters.') }}</p>
          </div>
        </div>
      </section>
    </template>
  </LibraryLayout>
</template>

<style scoped>
.library { container-type:inline-size; min-inline-size:0; font-size:.9rem }
header,.sections,.summary,.sections button,.search,.back { display:flex; align-items:center; gap:.55rem }
header { justify-content:space-between; flex-wrap:wrap; gap:1rem; margin-block-end:1.25rem }
.sections { flex-wrap:wrap; gap:.25rem }
.sections button,.browser button { border:0; background:none; padding:.5rem .65rem; min-block-size:2.3rem; border-radius:var(--ui-control-radius) }
.sections button { font-size:.85rem; color:var(--ui-text-secondary) }
.sections button[aria-pressed=true] { color:var(--ui-text-primary); background:var(--ui-bg-subtle); font-weight:650 }
.sections button:hover,.browser button:enabled:hover { background:var(--accent-wash) }
.filters { display:grid; grid-template-columns:minmax(0,1fr) minmax(9rem,25%) minmax(9rem,25%); gap:.5rem }
.filters>* { min-inline-size:0; inline-size:100%; padding:.5rem .75rem; border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); background:var(--ui-bg-surface); min-block-size:2.6rem }
.search input { inline-size:100%; border:0; padding:0; background:none; outline:none }
.search:focus-within,.library :focus-visible:not(input,article) { outline:2px solid var(--ui-brand); outline-offset:1px }
/* Keep native keyboard, focus, typeahead and dismissal. Unsupported or
   forced-color environments use the platform control and popup unchanged. */
@supports (appearance:base-select) and selector(select::picker(select)) {
  @media (forced-colors:none) and (pointer:fine) {
    .filters select,.filters select::picker(select) { appearance:base-select }
    .filters select { align-items:center; justify-content:space-between; gap:.5rem; cursor:pointer }
    .filters select:hover,.filters select:open { border-color:var(--ui-brand) }
    .filters select::picker-icon { color:var(--ui-text-secondary); font-size:.8rem }
    .filters select::picker(select) {
      background:var(--ui-bg-elevated); color:var(--ui-text-primary); font:inherit;
      border:1px solid var(--ui-border-subtle); border-radius:.65rem;
      padding:.3rem; margin-block:.25rem; overflow:clip;
      max-inline-size:calc(100vw - 1.5rem); box-shadow:0 6px 22px var(--rule)
    }
    /* The real option group uses the same native thumb as the result list. */
    .filters optgroup {
      display:block; max-block-size:min(21rem,40dvh); overflow-y:auto;
      font:inherit; text-align:start; overscroll-behavior:contain
    }
    .filters optgroup::before {
      padding:.3rem .625rem; font-size:.775rem; color:var(--ui-text-secondary)
    }
    .filters option { padding:.55rem .625rem; min-block-size:2.3rem; border-radius:.4rem; white-space:normal; overflow-wrap:anywhere }
    .filters option:hover { background:var(--ui-bg-subtle) }
    .filters option:checked { background:var(--accent-wash); color:var(--ui-brand); font-weight:600 }
    .filters option:focus-visible { outline-offset:-2px }
  }
}
.swatches { display:grid; grid-template-columns:repeat(auto-fit,minmax(4.2rem,1fr)); gap:.5rem; margin-block:1rem; font-size:.78rem }
.swatches>div>div { height:2.5rem; border:1px solid var(--ui-border-subtle); border-radius:.4rem; margin-block-end:.3rem }
.swatches code { font-size:.74rem; margin:0 }
.summary { justify-content:space-between; color:var(--ui-text-secondary); font-size:.825rem; margin-block:.4rem }
.summary button:disabled { visibility:hidden }
.split { display:grid; grid-template-columns:minmax(14rem,34%) minmax(0,1fr); border-block-start:1px solid var(--rule); min-inline-size:0 }
.results,article { min-inline-size:0; scroll-margin-block-start:.5rem }
.results {
  position:sticky; inset-block-start:calc(var(--bar-height) + .5rem); align-self:start;
  overflow-y:auto; max-block-size:max(12rem,calc(100dvh - 16.75rem)); scrollbar-gutter:stable;
  border-inline-end:1px solid var(--rule); padding:.55rem .6rem .55rem 0
}
.results .entry { display:grid; gap:.22rem; inline-size:100%; padding:.8rem; text-align:start; line-height:1.45; border-inline-start:3px solid transparent }
.entry span,.eyebrow,footer { color:var(--ui-text-secondary); font-size:.8rem }
.entry strong { font-size:.925rem; font-weight:600 }
.results .entry[aria-current=true] { background:var(--accent-wash); border-inline-start-color:var(--ui-brand) }
.results .entry[aria-current=true] strong { color:var(--ui-brand) }
.results .entry[aria-current=true] span { color:var(--ui-text-secondary) }
.results .entry:focus-visible { outline-offset:-3px }
.results .more { inline-size:100%; font-weight:600 }
article { padding:1.35rem 0 0 clamp(1rem,3cqi,2.4rem); line-height:1.65; overflow-wrap:anywhere }
article:focus { outline:none }
article:focus-visible h2 { outline:2px solid var(--ui-brand); outline-offset:3px }
article>* { max-inline-size:72ch }
[data-design-in-studio] { font-weight:600; text-underline-offset:.24em }
article h2 { font-size:clamp(1.25rem,3cqi,1.75rem); line-height:1.3; margin-block:.5rem .65rem; letter-spacing:-.025em }
article .scenario,footer p { color:var(--ui-text-secondary) }
article .guidance,article .tradeoff { margin-block-start:1.25rem }
article h3 { font-size:.85rem; color:var(--ui-brand) }
.guidance p,.tradeoff p { font-size:1rem; color:var(--ui-text-primary); white-space:pre-line }
.browser [data-open-motion],.browser [data-open-combobox] { color:var(--ui-brand); font-weight:600; background:var(--accent-wash); margin-top:.75rem }
.related { margin-block-start:1.2rem }
.related { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr)); gap:.1rem .65rem }
.related h3 { grid-column:1/-1 }
.browser .related button { text-align:start; display:flex; justify-content:space-between; gap:.4rem; align-items:center; padding:.4rem; font-size:.85rem; color:var(--ui-text-primary) }
.eyebrow span { margin-inline:.25rem }
footer { margin-block-start:1.5rem; border-block-start:1px solid var(--rule); padding-block-start:.75rem }
summary { padding-block:.55rem; color:var(--ui-brand); font-weight:600 }
.citations { display:grid; gap:.6rem; margin-block-start:.75rem }
.citations>div { padding:.65rem .85rem; background:var(--ui-bg-subtle); border-radius:.5rem }
.citations dt { font-size:.8rem; font-weight:550; color:var(--ui-text-primary) }
.citations dd { display:block; font-weight:400 }
.citations code { margin-block-start:.25rem; line-height:1.55; overflow-wrap:anywhere; color:var(--ui-text-secondary) }
code { display:block; font-size:.8rem; margin-block-start:.5rem; user-select:all }
.browser [data-related-back] { display:flex; align-items:center; gap:.4rem; padding-inline:0; margin-bottom:.4rem; text-align:start; color:var(--ui-brand); font-weight:600 }
.browser .back { display:none }
.empty { padding-block:3rem; text-align:center }
@container (width < 42rem) {
  .swatches { grid-template-columns:repeat(5,minmax(0,1fr)); gap:.275rem }
  .swatches span,.swatches code { font-size:.67rem }
  .filters { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .search { grid-column:1/-1 }
  .results,article { position:static; scrollbar-gutter:auto; scroll-margin-block-start:.4rem; max-block-size:none; overflow:visible; border:0; padding:.5rem 0 }
  .split { display:block }
  .entry span span { display:none }
  .browser:not(.reading) article,.reading :is(.filters,.summary,.results) { display:none }
  .browser .back { display:flex; margin-block-end:.8rem; background:var(--ui-bg-subtle) }
  .sections button { padding-inline:.45rem; min-block-size:2.6rem }
  .filters>* { padding-inline:.45rem }
  header { gap:.5rem; margin-block-end:.8rem }
}
@media (forced-colors:active) {
  .results .entry[aria-current=true],.sections button[aria-pressed=true] { border-inline-start:3px solid Highlight }
}
</style>
