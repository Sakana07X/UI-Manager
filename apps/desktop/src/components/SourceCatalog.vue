<script setup lang="ts">
import {computed, ref} from 'vue'
import {t,lang} from '../preferences'
import { catalog as knowledge, licenseLink } from './references'
import snapshot from '../assets/source-index.json'

const search=ref('')
const rows=computed(()=>snapshot.sources.filter(row=>
  [row.name,row.license,row.version].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())))
const pinned=snapshot.sources.length
</script>

<template>
  <section class="catalogue" data-source-catalog>
    <h3>{{t('外部来源','Source register')}} · {{snapshot.counts.registered}}</h3>
    <p>{{pinned}} {{t('个图标索引已锁定快照。登记或核验不代表已安装或用于当前项目。','icon indexes have pinned snapshots. Listing or verification does not imply installation or current project use.')}}</p>
    <p>{{t('待核验','Pending')}} {{snapshot.counts.pending}} · {{t('不纳入','Excluded')}} {{snapshot.counts.excluded}} · {{t('仅列出随附的公开图标索引。','Only bundled public icon indexes are named below.')}}</p>
    <details data-knowledge-sources>
      <summary>{{ t('设计参考（单独统计）','Design references (separate coverage)') }} · {{ knowledge.sources.length }} {{ t('个来源','sources') }} · {{ knowledge.entries.length }} {{ t('条','entries') }}</summary>
      <div v-for="source in knowledge.sources" :key="source.id">
        <strong>{{source.name}}</strong> · {{source.version}} · {{source.license}}
        <p v-if="source.author">{{source.author}}</p>
        <p>{{source.coverage[lang]}}</p>
        <p v-if="source.id==='reka-ui'">{{ t('以上是设计参考的收录范围。可操作的预览和依赖许可另见「设计库 → 上游组件」。','This describes the reference index only. Live previews and dependency notices are under Design library → Upstream components.') }}</p>
        <code>{{source.url}}</code>
        <code v-if="source.licensePath">{{licenseLink(source)}}</code>
      </div>
    </details>
    <div class="filters">
      <input v-model="search" type="search" :placeholder="t('名称或许可','Name or license')" :aria-label="t('搜索外部来源','Search sources')">
    </div>
    <ol tabindex="0" :aria-label="t('来源清单','Source list')">
      <li v-for="row in rows" :key="row.name" :data-source="row.name">
        <strong>{{row.name}}</strong>
        <span>{{t('已锁定快照','Pinned snapshot')}}</span>
        <code>{{row.license ?? t('无许可声明','License not listed')}} {{row.version}}</code>
      </li>
    </ol>
    <p v-if="!rows.length" role="status">{{t('未找到匹配来源。','No matching source.')}}</p>
    <details>
      <summary>{{t('第三方许可通知','Third-party notices')}} · THIRD_PARTY_NOTICES.md</summary>
      <pre tabindex="0">{{snapshot.notices}}</pre>
    </details>
  </section>
</template>

<style scoped>
.catalogue { display:grid; gap:.75rem; font-size:.8125rem }
.catalogue p { margin:0; color:var(--ui-text-secondary) }
.filters { display:flex; flex-wrap:wrap; gap:.5rem }
.filters input { flex:1 1 10rem }
.filters :is(select,input) { padding:.4rem .625rem; border-radius:.4rem; border:1px solid var(--ui-border-default); background:var(--ui-bg-surface) }
.catalogue ol,.catalogue pre { overflow:auto; overscroll-behavior:contain; max-block-size:34dvh; margin:0; padding:0 }
.catalogue li { display:grid; grid-template-columns:1fr auto; gap:.25rem; padding-block:.625rem; border-block-start:1px solid var(--ui-border-subtle) }
.catalogue code { grid-column:1/-1; color:var(--ui-text-secondary) }
.catalogue pre { margin-block-start:.65rem; padding:.75rem; background:var(--ui-bg-surface); font:.75rem/1.6 var(--ui-mono); white-space:pre-wrap; overflow-wrap:anywhere }
</style>
