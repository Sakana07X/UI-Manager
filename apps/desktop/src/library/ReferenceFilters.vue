<script setup lang="ts">
import { t } from '../preferences'
import type { LibraryBrowser } from './useLibraryBrowser'
import { computed, ref } from 'vue'
import { UiBadge, UiButton } from '@ui-manager/components'
import { catalog } from '../components/references'
import ToolIcon from '../components/ToolIcon.vue'

const props = defineProps<{ browser: LibraryBrowser }>()
const { source, category, categories, search, matches, active, select } = props.browser
const sourceCount = computed(() => new Set(matches.value.map(({entry}) => entry.sourceId)).size)
const input = ref<HTMLInputElement>()
const counts = new Map(catalog.sources.map(item =>
  [item.id, catalog.entries.filter(entry => entry.sourceId === item.id).length]))
const expanded = ref(false)
function clear() {
  source.value=''
  category.value=''
  search.value=''
  input.value?.focus()
}
</script>

<template>
  <div class="filters">
    <label class="search">
      <ToolIcon name="search" size="1.1rem"/>
      <input v-model="search" ref="input" data-design-search type="search" maxlength="150"
        :aria-label="t('搜索设计参考','Search references')" :placeholder="t('搜索场景、原则或条目编号','Search scenarios, guidance or IDs')"
        @keydown.enter="matches.length===1 && active && select(active.id)">
    </label>
    <select v-model="source" data-design-source name="reference-source" :aria-label="t('资料来源','Source')">
      <optgroup :label="t('资料来源','Source')">
        <option value="">{{ t('全部来源','All sources') }} · {{ catalog.sources.length }}</option>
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
    <span role="status"><UiBadge tone="brand">{{ matches.length }} {{ t('条参考',matches.length===1 ? 'reference' : 'references') }}</UiBadge>
      {{ sourceCount }} {{ t('个来源',sourceCount===1 ? 'source' : 'sources') }}
    </span>
    <button type="button" data-source-toggle :aria-expanded="expanded" @click="expanded=!expanded">
      {{ t('来源快选','Quick sources') }} · {{ counts.size }} {{ expanded ? '−' : '+' }}
    </button>
    <UiButton v-if="source || category || search" variant="quiet" @click="clear">{{ t('清除筛选','Clear filters') }}</UiButton>
  </div>
  <div v-if="expanded" class="strip">
    <button v-for="item in catalog.sources" :key="item.id" type="button" :data-source-chip="item.id"
      :aria-pressed="source===item.id" @click="source=source===item.id?'':item.id">
      {{ item.name }} · {{ counts.get(item.id) }}
    </button>
  </div>
</template>

<style scoped>
.strip { display:flex; gap:.4rem; overflow-x:auto; padding:.35rem; scrollbar-width:thin; margin-bottom:.5rem }
.strip button,[data-source-toggle] { flex:none; font-size:.825rem; border-radius:2rem; padding:.45rem .75rem; border:1px solid var(--rule); background:var(--paper) }
.strip button:hover,.strip button[aria-pressed=true],[data-source-toggle]:hover { color:var(--ui-brand); background:var(--accent-wash); border-color:currentColor }
[data-source-toggle] { margin-inline-end:auto }
.search,.summary,[role=status] { display:flex; align-items:center; gap:.55rem }
.filters { display:grid; grid-template-columns:minmax(0,1fr) minmax(9rem,35%) minmax(9rem,22%); gap:.5rem }
.filters>* { min-inline-size:0; inline-size:100%; padding:.5rem .75rem; border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); background:var(--ui-bg-surface); min-block-size:2.6rem }
.search input { inline-size:100%; border:0; padding:0; background:none; outline:none }
.search:focus-within { outline:2px solid var(--ui-brand); outline-offset:1px }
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
.summary { justify-content:space-between; color:var(--ui-text-secondary); font-size:.825rem; min-block-size:2.5rem; margin-block:.4rem }
@container (width < 40rem) {
  .filters { grid-template-columns:minmax(0,3fr) minmax(0,2fr) }
  .search { grid-column:1/-1 }
  .filters>* { padding-inline:.45rem }
  .summary { flex-wrap:wrap }
}
</style>
