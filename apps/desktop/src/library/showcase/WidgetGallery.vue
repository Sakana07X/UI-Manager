<script setup lang="ts">
import { computed, ref } from 'vue'
import { UiButton, UiInput } from '@ui-manager/components'
import { lang, t } from '../../preferences'
import ToolIcon from '../../components/ToolIcon.vue'
import { injectPlayground } from '../playground/usePlayground'
import { widgetConfig } from '../playground/settings'
import { widgets } from '../../components/upstream/widgets/registry'

defineProps<{ initial:string }>()
const emit = defineEmits<{ back:[] }>()
function directory() {
  document.querySelector<HTMLElement>('[data-motion-directory] h2')?.focus()
}
const playground = injectPlayground()
function category(key:string) {
  if (key.startsWith('actions-') || ['fluffy-fox','cold-ape'].includes(key)) return 'action'
  if (key.startsWith('gestures-') || ['interaction-release','face-switch','ugly-dog','white-parrot','warm-falcon'].includes(key)) return 'gesture'
  return 'focus'
}
const cards = widgets.map(widget => {
  const { key, entry, origin, author } = widget
  const search = [entry.id,origin.name,author,...entry.tags,...Object.values(entry.title),
    ...Object.values(entry.recommendation)].join(' ').toLowerCase()
  return { ...widget, search, group:category(key) }
})
const filter = ref('')
const query = ref('')
const shown = computed(() => cards.filter(c => (!filter.value || filter.value===c.group)
  && c.search.includes(query.value.trim().toLowerCase())))
</script>

<template>
  <section data-widget-gallery>
    <div class="row">
      <h2>{{ t('原版微件','Original widgets') }} · 22</h2>
      <UiButton variant="quiet" data-to-motion @click="directory">{{ t('动效目录','Motion directory') }} ↓</UiButton>
    </div>
    <div class="filters">
      <nav :aria-label="t('交互品类','Interaction types')">
        <button v-for="(label,id) in {
          '':t('全部','All'),action:t('操作与反馈','Actions'),gesture:t('开关与手势','Switches & gestures'),focus:t('焦点与悬停','Focus & hover')
        }" :key="id" type="button" :data-widget-filter="id" :aria-pressed="id===filter" @click="filter=id">{{ label }}</button>
      </nav>
      <div class="search">
        <UiInput v-model="query" type="search" data-widget-search :label="t('搜索微件','Search widgets')" hide-label
          :placeholder="t('搜索微件、来源或效果','Search widgets or effects')" />
        <strong role="status">{{ shown.length }} / {{ cards.length }}</strong>
      </div>
    </div>
    <p v-if="!shown.length" class="empty">{{ t('没有匹配的微件，请更换关键词或品类。','Try a different search or category.') }}</p>
    <div class="wall">
      <article v-for="{entry,origin,motion,view,author,path} in shown" :key="entry.id" :data-widget="entry.id" :data-linked="entry.id===initial || undefined">
        <UiButton v-if="entry.id===initial" data-motion-back variant="secondary" @click="emit('back')">
          ← {{ t('返回规范详情','Back to reference') }}
        </UiButton>
        <div class="pad">
          <component :is="view" :config="widgetConfig(motion,playground.blocked.value?0:motion.duration,lang==='en')" />
        </div>
        <h3>{{ entry.title[lang] }}</h3>
        <div class="row">
          <small>{{ origin.name }} · {{ origin.license }}</small>
          <UiButton variant="secondary" data-open-widget @click="playground.open({kind:'widget',entry})">
            <ToolIcon name="adjustments" size="1rem" />{{ t('体验台调参','Tune') }}
          </UiButton>
        </div>
        <details>
          <summary>{{ t('交互要点与出处','Notes & credits') }}</summary>
          <p>{{ entry.recommendation[lang] }}</p><p>{{ entry.counterexample[lang] }}</p>
          <p>{{ author }} · {{ origin.ref }}</p>
          <code>{{ path }}</code>
        </details>
      </article>
    </div>
  </section>
</template>

<style scoped>
section { border-top:1px solid var(--rule); padding-block:1rem; line-height:1.55; overflow-wrap:anywhere }
.filters,nav,.row,.search { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem }
.filters,.row { justify-content:space-between }
h2 { font-size:1.2rem }
.filters { margin-block:.75rem 1rem }
.search { flex-wrap:nowrap; min-width:0 }
strong,small { color:var(--ui-text-secondary); font-size:.8rem }
strong { white-space:nowrap; font-variant-numeric:tabular-nums }
nav button { padding:.5rem .85rem; min-height:2.5rem; border-radius:2rem; border:1px solid var(--rule);
  color:inherit; background:var(--ui-bg-surface); font:inherit; cursor:pointer }
nav button:hover { background:var(--ui-bg-subtle) }
nav button:focus-visible { outline:2px solid var(--ui-brand); outline-offset:3px }
nav [aria-pressed=true] { color:var(--ui-brand); border-color:currentColor; background:var(--accent-wash); font-weight:650 }
.wall { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr)); gap:1rem; align-items:start }
article { display:grid; grid-template-columns:minmax(0,1fr); gap:.55rem; padding:.8rem; border:1px solid var(--rule);
  background:var(--ui-bg-surface); border-radius:1rem }
.pad {
  border-radius:.7rem; padding-block:.4rem; overflow:clip;
  --ui-widget-board:light-dark(#f2f2f3,#161618); background:var(--ui-widget-board);
}
.pad:has([data-demo=brave-emu]) { padding-block:1.25rem }
.pad:has([data-demo=strange-hound]) { background:var(--ui-widget-glow,#e8e8e8) }
h3 { font-size:1rem; padding-top:.25rem }
details { border-top:1px solid var(--rule); font-size:.85rem }
summary { padding-top:.6rem; cursor:pointer; color:var(--ui-brand) }
p,code { display:block; margin-top:.55rem; color:var(--ui-text-secondary); user-select:text }
.empty { padding:2rem; text-align:center }
@container (width < 30rem) {
  .filters nav { display:grid; width:100%; grid-template-columns:repeat(2,minmax(0,1fr)) }
  .search { justify-content:space-between; width:100% }
}
</style>
