<script setup lang="ts">
import { t, lang } from '../preferences'
import type { LibraryBrowser } from './useLibraryBrowser'
import { sources } from '../components/references'
import { topic } from './useLibraryBrowser'

const props = defineProps<{ browser: LibraryBrowser }>()
const { source, category, rows, active, select, matches, more, results } = props.browser
</script>

<template>
  <div ref="results" class="results" role="group" :aria-label="t('参考条目','References')">
    <button v-for="{entry} in rows" :key="entry.id" type="button" class="entry"
      :data-design-entry="entry.id" :aria-current="active?.id===entry.id" @click="select(entry.id)">
      <span v-if="!source || !category"><template v-if="!category">{{ topic(entry.topicId) ?? entry.sourceCategoryLabel[lang] }}</template><span v-if="!source" :class="{ secondary:!category }">{{ category ? '' : ' · ' }}{{ sources.get(entry.sourceId)?.name }}</span></span>
      <strong>{{ entry.title[lang] }}</strong>
    </button>
    <button v-if="rows.length<matches.length" type="button" class="more" @click="more">{{ t('显示更多','Show more') }} · {{ rows.length }}/{{matches.length}}</button>
  </div>
</template>

<style scoped>
button { border:0; background:none; padding:.5rem .65rem; min-block-size:2.3rem; border-radius:var(--ui-control-radius) }
button:enabled:hover { background:var(--accent-wash) }
.results { min-inline-size:0; scrollbar-width:thin; overflow-wrap:anywhere;
  position:sticky; inset-block-start:calc(var(--bar-height) + .5rem); align-self:start;
  overflow-y:auto; max-block-size:max(12rem,calc(100dvh - 18rem)); scrollbar-gutter:stable;
  border-inline-end:1px solid var(--rule); padding:.55rem .6rem .55rem 0
}
.results .entry { display:grid; gap:.22rem; inline-size:100%; padding:.8rem; text-align:start; line-height:1.45; border-inline-start:3px solid transparent }
.entry span { color:var(--ui-text-secondary); font-size:.8rem }
.entry strong { font-size:.925rem; font-weight:600 }
.results .entry[aria-current=true] { background:var(--accent-wash); border-inline-start-color:var(--ui-brand) }
.results .entry[aria-current=true] strong { color:var(--ui-brand) }
.results .entry[aria-current=true] span { color:var(--ui-text-secondary) }
.results .entry:focus-visible { outline-offset:-3px }
.results .more { inline-size:100%; font-weight:600 }
@media (width <= 800px) {
  .results { max-block-size:max(12rem,calc(100dvh - 24rem)) }
}
@container (width < 40rem) {
  .results { position:static; scrollbar-gutter:auto; scroll-margin-block-start:.4rem; max-block-size:none; overflow:visible; border:0; padding:.5rem 0 }
  .entry .secondary { display:none }
}
@media (forced-colors:active) {
  .entry[aria-current=true] { border-inline-start:3px solid Highlight }
}
</style>
