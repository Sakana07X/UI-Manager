<script setup lang="ts">
import { computed, ref } from 'vue'
import { UiButton, UiInput } from '@ui-manager/components'
import { lang, t } from '../../preferences'
import { byId, licenseLink, sources } from '../../components/references'
import ToolIcon from '../../components/ToolIcon.vue'
import { injectPlayground } from '../playground/usePlayground'
import { settings, widgetConfig } from '../playground/settings'
import PlayableWidget from '../playground/PlayableWidget.vue'

const playground = injectPlayground()
const order = [
  'actions-copy','gestures-step','face-switch','actions-send','gestures-radial','actions-download',
  'actions-bell','actions-hint','ugly-dog','white-parrot','interaction-release','warm-falcon',
  'afraid-yak','tame-sloth','mean-wolverine','big-baboon','strange-hound','brave-emu',
  'visible-focus','press-opacity','fluffy-fox','cold-ape',
]
function category(key:string) {
  if (key.startsWith('actions-') || ['fluffy-fox','cold-ape'].includes(key)) return 'action'
  if (key.startsWith('gestures-') || ['interaction-release','face-switch','ugly-dog','white-parrot','warm-falcon'].includes(key)) return 'gesture'
  return 'focus'
}
const cards = order.flatMap(key => {
  const entry = byId.get('ui-moments-'+key) ?? byId.get('uiverse-galaxy-'+key)
  const origin = entry && sources.get(entry.sourceId)
  if (!entry || origin?.license!=='MIT') return []
  const search = [entry.id,origin.name,...entry.tags,...Object.values(entry.title),
    ...Object.values(entry.recommendation)].join(' ').toLowerCase()
  return [{ entry, origin, search, group:category(key), motion:settings(entry,true) }]
})
const filter = ref('')
const query = ref('')
const shown = computed(() => cards.filter(c => (!filter.value || filter.value===c.group)
  && c.search.includes(query.value.trim().toLowerCase())))
</script>

<template>
  <section data-widget-gallery>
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
      <article v-for="{entry,origin,motion} in shown" :key="entry.id" :data-widget="entry.id">
        <div class="pad">
          <PlayableWidget :config="widgetConfig(motion,playground.blocked.value?0:motion.duration,lang==='en')" />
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
          <p>{{ origin.author }} · {{ origin.version }}</p>
          <code>{{ entry.url }}</code><code>{{ licenseLink(origin) }}</code>
        </details>
      </article>
    </div>
  </section>
</template>

<style scoped>
section { border-top:1px solid var(--rule); padding-block:1rem; line-height:1.55; overflow-wrap:anywhere }
.filters,nav,.row,.search { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem }
.filters,.row { justify-content:space-between }
.filters { margin-bottom:1rem }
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
  --sample-accent:var(--ui-brand); --sample-sheet:var(--ui-bg-surface); --sample-ink:var(--ui-text-primary);
  --tint:var(--ui-brand); border-radius:.7rem; padding-block:.4rem; overflow:clip;
  background:radial-gradient(color-mix(in srgb,var(--tint) 17%,transparent) 1px,transparent 1px) 0 0/14px 14px,
    linear-gradient(135deg,var(--ui-bg-subtle),color-mix(in srgb,var(--tint) 12%,var(--ui-bg-surface)));
}
article:nth-child(3n+2) .pad { --sample-accent:var(--ui-success); --tint:var(--ui-success) }
article:nth-child(3n) .pad { --sample-accent:var(--ui-warning); --tint:var(--ui-warning) }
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
