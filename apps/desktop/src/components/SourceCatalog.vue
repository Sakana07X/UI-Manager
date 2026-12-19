<script setup lang="ts">
import {computed, ref} from 'vue'
import {UiBadge} from '@ui-manager/components'
import {t,lang} from '../preferences'
import {catalog, licenseLink} from './references'
import snapshot from '../assets/source-index.json'

const licenses = import.meta.glob<string>('../../../../packages/design-knowledge/extensions/*/LICENSE.txt',
  {query:'?raw',import:'default',eager:true})
const sources = catalog.sources.map(source => ({
  ...source, count:catalog.entries.filter(entry=>entry.sourceId===source.id).length,
  text:licenses['../../../../packages/design-knowledge/extensions/'+source.id+'/LICENSE.txt'],
}))
const types = [...new Set([...sources,...snapshot.sources].flatMap(row=>row.license.split(' AND ')))]
const search = ref('')
const license = ref('')
function matches(row:{license:string}, fields:string[]) {
  return (!license.value || row.license.split(' AND ').includes(license.value)) &&
    [row.license,...fields].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
}
const references = computed(()=>sources.filter(row=>matches(row,[row.name,row.version,row.author,row.coverage[lang.value]])))
const icons = computed(()=>snapshot.sources.filter(row=>matches(row,[row.name,row.version])))
</script>

<template>
  <section class="catalogue" data-source-catalog>
    <div class="filters">
      <input v-model="search" type="search" :placeholder="t('搜索来源、作者或许可','Search sources, authors or licenses')" :aria-label="t('搜索外部来源','Search sources')">
      <select v-model="license" data-source-license :aria-label="t('按许可筛选','Filter by license')">
        <option value="">{{ t('全部许可','All licenses') }}</option>
        <option v-for="type in types" :key="type">{{type}}</option>
      </select>
    </div>
    <p role="status">
      {{ t('设计来源','Design sources') }} {{references.length}} / {{sources.length}} ·
      {{ t('图标索引','Icon indexes') }} {{icons.length}} / {{snapshot.sources.length}}
    </p>
    <div class="register" tabindex="0" role="region" :aria-label="t('来源清单','Source list')">
      <div data-knowledge-sources>
        <article v-for="source in references" :key="source.id" :data-reference-source="source.id">
          <div class="bar">
            <h3>{{source.name}}</h3>
            <UiBadge>{{source.count}} {{t('条','items')}}</UiBadge>
            <UiBadge tone="brand">{{source.license}}</UiBadge>
          </div>
          <p>{{source.coverage[lang]}}</p>
          <RouterLink :to="{path:'/library',query:{source:source.id}}" :data-browse-source="source.id">
            {{t('浏览该来源全部条目','Browse all entries')}} →
          </RouterLink>
          <details>
            <summary>{{t('查看本地许可','View local license')}} · {{source.version}}</summary>
            <p>{{source.author}}</p>
            <p v-if="source.id==='reka-ui'">{{ t('预览与依赖许可另见「设计库 → 交互微件与组件 → Reka UI」。','See Design library → Widgets & components → Reka UI for previews and dependency notices.') }}</p>
            <code>{{licenseLink(source) || source.url}}</code>
            <pre tabindex="0">{{source.text}}</pre>
          </details>
        </article>
      </div>
      <section v-if="icons.length">
        <h3>{{t('已锁定快照的图标索引','Pinned icon indexes')}}</h3>
        <div v-for="row in icons" :key="row.name" class="bar" :data-source="row.name">
          <strong>{{row.name}} · {{row.version}}</strong>
          <UiBadge>{{row.license}}</UiBadge>
        </div>
        <p>{{t('登记','Registered')}} {{snapshot.counts.registered}} · {{t('待核验','Pending')}} {{snapshot.counts.pending}} · {{t('不纳入','Excluded')}} {{snapshot.counts.excluded}}</p>
        <p>{{t('仅展示随附的公开图标索引。登记不代表已安装或用于当前项目。','Only bundled public indexes are listed. Registration does not imply installation or project use.')}}</p>
      </section>
      <p v-if="!references.length && !icons.length">{{t('未找到匹配来源，请更换关键词或许可。','No matches. Try another keyword or license.')}}</p>
    </div>
    <details class="notices">
      <summary>{{t('图标许可通知','Icon notices')}} · THIRD_PARTY_NOTICES.md</summary>
      <pre tabindex="0">{{snapshot.notices}}</pre>
    </details>
  </section>
</template>

<style scoped>
.catalogue { display:grid; grid-template-rows:auto auto minmax(0,1fr) auto; gap:.75rem; min-block-size:0; font-size:var(--small) }
.catalogue > * { min-inline-size:0 }
p,code { margin:0; color:var(--ui-text-secondary) }
.filters { display:flex; flex-wrap:wrap; gap:.5rem }
.filters input { flex:1 1 10rem }
.filters :is(select,input) { padding:.55rem .625rem; border-radius:var(--ui-control-radius); border:1px solid var(--ui-border-default); background:var(--ui-bg-surface) }
.register,pre { overflow:auto; padding-inline-end:.625rem }
.register { border-block:1px solid var(--ui-border-subtle); scrollbar-width:thin }
.register > p { padding-block:1rem }
article, .register section { display:grid; gap:.5rem; padding-block:.875rem }
article + article, [data-knowledge-sources]:not(:empty) + section { border-block-start:1px solid var(--ui-border-subtle) }
.bar { gap:.5rem; flex-wrap:wrap }
article a { justify-self:start; padding-block:.25rem; color:var(--ui-brand); font-weight:600 }
h3 { font-size:var(--ui-body) }
summary { color:var(--ui-brand); font-weight:550 }
summary:focus-visible { outline-offset:-2px }
pre { margin-block-start:.65rem; padding:.75rem; background:var(--ui-bg-subtle); font:.75rem/1.6 var(--ui-mono); white-space:pre-wrap; overflow-wrap:anywhere; max-block-size:26dvh }
@media (width < 1024px) {
  .register { max-block-size:60dvh }
  .catalogue { grid-template-rows:auto }
}
</style>
