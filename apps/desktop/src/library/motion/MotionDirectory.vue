<script setup lang="ts">
import { selection as referenceItem } from '../kit/useDesignKit'
import { computed, ref } from 'vue'
import { UiBadge, UiButton } from '@ui-manager/components'
import { t, lang } from '../../preferences'
import { catalog, sources } from '../../components/references'
import { injectPlayground } from '../playground/usePlayground'
import type { Selection } from '../showcase/BuiltinCatalog'
import { byWidgetId } from '../../components/upstream/widgets/registry'

defineProps<{ selection:Selection; initial:string }>()
const emit = defineEmits<{ back:[] }>()
const playground = injectPlayground()
const scrollGuides = ['scrolltide-skill-scroll-checkpoints','scrolltide-skill-stall']
const entries = catalog.entries.filter(entry => !byWidgetId.has(entry.id) &&
  (entry.kind==='motion' || entry.timing || scrollGuides.includes(entry.id)))
const filter = ref('')
const origins = [...new Set(entries.map(entry => entry.sourceId))]
const shown = computed(() => entries.filter(e => !filter.value || e.sourceId===filter.value)
  .map(entry => ({ entry, item:referenceItem(entry) })))
</script>

<template>
  <section data-motion-directory>
    <h2 tabindex="-1">{{ t('动效目录','Motion directory') }} <UiBadge tone="brand" role="status">{{ shown.length }}</UiBadge></h2>
    <nav :aria-label="t('动效来源','Motion sources')">
      <button v-for="id in ['',...origins]" :key="id" type="button" :data-motion-filter="id"
        :aria-pressed="id===filter" @click="filter=id">{{ sources.get(id)?.name ?? t('全部','All') }}</button>
    </nav>
    <div class="matrix">
      <article v-for="{entry,item} in shown" :key="entry.id" :data-motion-entry="entry.id" :data-linked="entry.id===initial || undefined">
        <UiButton v-if="entry.id===initial" data-motion-back variant="secondary" @click="emit('back')">
          ← {{ t('返回规范详情','Back to reference') }}
        </UiButton>
        <small>{{ item.sourceName }} · {{ item.license }}</small>
        <h3>{{ entry.title[lang] }}</h3>
        <div v-if="entry.timing" class="tags">
          <UiBadge tone="brand">{{ entry.timing.duration }}</UiBadge>
          <UiBadge>{{ entry.timing.trigger }}</UiBadge>
          <UiBadge>{{ entry.timing.easing }}</UiBadge>
        </div>
        <strong v-else>{{ t('指南 · 使用示例参数','Guide · illustrative settings') }}</strong>
        <p>{{ entry.recommendation[lang] }}</p>
        <details>
          <summary>{{ t('反例与出处','Pitfalls & source') }}</summary>
          <p>{{ entry.counterexample[lang] }}</p><code>{{ entry.url }}</code>
        </details>
        <footer>
          <UiButton variant="secondary" data-load-preset @click="playground.open({kind:'motion',entry})">{{ t('体验台调参','Tune in playground') }}</UiButton>
          <UiButton variant="quiet" :aria-pressed="selection.has(item.id)" @click="selection.toggle(item)">{{ selection.label(item.id) }}</UiButton>
        </footer>
      </article>
    </div>
  </section>
</template>

<style scoped>
section { border-top:1px solid var(--rule); padding-block:1rem; line-height:1.55; overflow-wrap:anywhere }
h2 { font-size:1.2rem }
nav, footer, .tags { display:flex; flex-wrap:wrap; align-items:center; gap:.45rem }
nav { margin:.8rem 0 1.1rem }
nav button { padding:.5rem .8rem; min-height:2.6rem; background:var(--ui-bg-surface); color:inherit;
  border:1px solid var(--rule); border-radius:2rem; font:inherit; cursor:pointer }
nav button:hover { background:var(--ui-bg-subtle) }
nav button:focus-visible { outline:2px solid var(--ui-brand); outline-offset:3px }
nav [aria-pressed=true] { color:var(--ui-brand); border-color:currentColor; background:var(--accent-wash); font-weight:600 }
.matrix { display:grid; gap:1rem; grid-template-columns:repeat(auto-fill,minmax(min(100%,19rem),1fr)) }
article { min-width:0; display:flex; flex-direction:column; gap:.65rem; border:1px solid var(--rule);
  background:var(--ui-bg-surface); border-radius:.85rem; padding:1rem }
h3 { font-size:1rem }
small,details p { color:var(--ui-text-secondary) }
summary { cursor:pointer; color:var(--ui-brand); padding-block:.4rem }
footer { margin-top:auto; justify-content:space-between; border-top:1px solid var(--rule); padding-top:.75rem }
code { font:.8rem/1.55 var(--ui-mono,monospace); user-select:text }
</style>
