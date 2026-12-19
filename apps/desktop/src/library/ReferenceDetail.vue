<script setup lang="ts">
import { inject } from 'vue'
import { UiButton } from '@ui-manager/components'
import type { DesignKitApi } from './kit/types'
import { injectPlayground } from './playground/usePlayground'
import { selection } from './kit/useDesignKit'
import { t, lang } from '../preferences'
import type { LibraryBrowser } from './useLibraryBrowser'
import { project, dirty, requestedScenario } from '../host'
import { licenseLink } from '../components/references'
import { topic } from './useLibraryBrowser'
import SourcePattern from '../components/SourcePattern.vue'
import ToolIcon from '../components/ToolIcon.vue'

const props = defineProps<{ browser: LibraryBrowser }>()
const playground = injectPlayground()
const kit = inject<DesignKitApi>('design-kit-api')!
const { active, origin, detail, previous, related, fromLayout, follow, back, returnReference } =
  props.browser
const emit = defineEmits<{ motion: [id: string]; combobox: [] }>()
</script>

<template>
  <article v-if="active && origin" ref="detail" tabindex="-1" :data-design-detail="active.id" aria-labelledby="reference-title" @keydown.esc.stop.prevent="returnReference">
    <button type="button" class="back" @click="back"><ToolIcon name="arrow-left" size="1rem" />{{ t('返回列表','Back to list') }}</button>
    <button v-if="previous" type="button" data-related-back @click="returnReference">
      <ToolIcon name="arrow-left" size="1rem" />{{t('返回：','Back to: ')}}{{previous.title[lang]}}
    </button>
    <div class="eyebrow">{{ origin.name }} <span>/</span> {{ topic(active.topicId) ?? active.sourceCategoryLabel[lang] }}</div>
    <div class="heading">
      <h2 id="reference-title">{{ active.title[lang] }}</h2>
      <UiButton variant="secondary" :data-kit-toggle="active.id" :aria-pressed="kit.has(active.id)"
        @click="kit.toggle(selection(active))">{{ kit.has(active.id) ? t('已在清单','In kit') : t('加入灵感清单','Add to kit') }}</UiButton>
      <UiButton v-if="active.kind==='material' || active.kind==='style'" data-open-material @click="playground.open({kind:'material',entry:active})">
        {{ t('体验台调参','Tune in playground') }}
      </UiButton>
    </div>
    <p v-if="active.kind!=='scenario' && active.when?.[lang] && (lang==='zh' || !active.timing)" class="scenario">{{ active.when[lang] }}</p>
    <RouterLink v-if="active.kind==='scenario' && project?.ready && !project.readOnly && !dirty" data-design-in-studio
      to="/studio" @click="requestedScenario={id:active.id,layoutId:fromLayout?.id}">
      {{fromLayout ? t('在项目中比较「'+fromLayout.title.zh+'」','Compare “'+fromLayout.title.en+'” in this project') : t('在当前项目中提炼方案','Design for this project')}}
      <ToolIcon name="arrow-right" size="1rem" />
    </RouterLink>
    <SourcePattern v-if="active.sections?.length" :sections="active.sections" :geometry="active.geometry" :motion="false" />
    <button v-if="active.sourceId==='reka-ui'" type="button" data-open-combobox @click="emit('combobox')">
      {{ t('试用组合框','Try the combobox') }} <ToolIcon name="arrow-right" size="1rem" />
    </button>
    <div class="guidance">
      <h3>{{ t('设计建议','Guidance') }}</h3>
      <p>{{ active.recommendation[lang] }}</p>
    </div>
    <SourcePattern v-if="active.kind==='motion'" :timing="active.timing" motion />
    <button v-if="['ui-moments-press-opacity','animation-handbook-press-scale','uiverse-galaxy-face-switch'].includes(active.id)"
      type="button" data-open-motion @click="emit('motion', active.id)">{{ t('试用并比较动效','Try and compare motion') }} <ToolIcon name="arrow-right" size="1rem" /></button>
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
        <p v-if="origin.id==='reka-ui'" data-component-scope>{{ t('以上仅指参考资料。实际组件另见「交互微件与组件 → Reka UI」。','This scope applies to references only. See Widgets & components → Reka UI for live examples.') }}</p>
        <dl class="citations">
          <div><dt>{{t('资料原文','Source')}}</dt><dd><code>{{ active.url }}</code></dd></div>
          <div><dt>{{t('许可','License')}}</dt><dd><code data-design-license>{{licenseLink(origin)}}</code></dd></div>
          <div v-if="active.palette"><dt>{{t('配色依据','Palette')}}</dt><dd><code>{{ active.palette.sourceKey }} · {{ active.palette.url }}</code></dd></div>
        </dl>
      </details>
    </footer>
  </article>
</template>

<style scoped>
.heading { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.5rem }
button:not(.heading button) { border:0; background:none; padding:.5rem .65rem; min-block-size:2.3rem; border-radius:var(--ui-control-radius) }
button:not(.heading button):enabled:hover { background:var(--accent-wash) }
.eyebrow,footer { color:var(--ui-text-secondary); font-size:.8rem }
article { min-inline-size:0; scroll-margin-block-start:.5rem }
.swatches { display:grid; grid-template-columns:repeat(auto-fit,minmax(4.2rem,1fr)); gap:.5rem; margin-block:1rem; font-size:.78rem }
.swatches>div>div { height:2.5rem; border:1px solid var(--ui-border-subtle); border-radius:.4rem; margin-block-end:.3rem }
.swatches code { font-size:.74rem; margin:0 }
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
[data-open-motion],[data-open-combobox] { color:var(--ui-brand); font-weight:600; background:var(--accent-wash); margin-top:.75rem }
.related { margin-block-start:1.2rem }
.related { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr)); gap:.1rem .65rem }
.related h3 { grid-column:1/-1 }
.related button { text-align:start; display:flex; justify-content:space-between; gap:.4rem; align-items:center; padding:.4rem; font-size:.85rem; color:var(--ui-text-primary) }
.eyebrow span { margin-inline:.25rem }
footer { margin-block-start:1.5rem; border-block-start:1px solid var(--rule); padding-block-start:.75rem }
summary { padding-block:.55rem; color:var(--ui-brand); font-weight:600 }
.citations { display:grid; gap:.6rem; margin-block-start:.75rem }
.citations>div { padding:.65rem .85rem; background:var(--ui-bg-subtle); border-radius:.5rem }
.citations dt { font-size:.8rem; font-weight:550; color:var(--ui-text-primary) }
.citations dd { display:block; font-weight:400 }
.citations code { margin-block-start:.25rem; line-height:1.55; overflow-wrap:anywhere; color:var(--ui-text-secondary) }
code { display:block; font-size:.8rem; margin-block-start:.5rem; user-select:all }
[data-related-back] { display:flex; align-items:center; gap:.4rem; padding-inline:0; margin-bottom:.4rem; text-align:start; color:var(--ui-brand); font-weight:600 }
.back { display:none }
@container (width < 40rem) {
  .swatches { grid-template-columns:repeat(5,minmax(0,1fr)); gap:.275rem }
  .swatches span,.swatches code { font-size:.67rem }
  article { position:static; scrollbar-gutter:auto; scroll-margin-block-start:.4rem; max-block-size:none; overflow:visible; border:0; padding:.5rem 0 }
  .back { display:flex; align-items:center; gap:.5rem; margin-block-end:.8rem; background:var(--ui-bg-subtle) }
}
</style>
