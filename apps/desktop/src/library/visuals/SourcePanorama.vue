<script setup lang="ts">
import { computed } from 'vue'
import { UiBadge, UiButton } from '@ui-manager/components'
import { catalog } from '../../components/references'
import { t, lang } from '../../preferences'
import { topic } from '../useLibraryBrowser'

const emit = defineEmits<{ browse:[source:string] }>()
const summaries = computed(() => catalog.sources.map(source => {
  const rows = catalog.entries.filter(entry => entry.sourceId===source.id)
  const counts = new Map<string, number>()
  for (const entry of rows) {
    const label = topic(entry.topicId) ?? entry.sourceCategoryLabel[lang.value]
    counts.set(label, (counts.get(label) ?? 0)+1)
  }
  const topics = [...counts].sort((a,b) => b[1]-a[1]).slice(0,3).map(([label])=>label)
  return { source, count:rows.length, topics }
}))
</script>

<template>
  <div class="wall">
    <article v-for="{source,count,topics} in summaries" :key="source.id" class="sample" :data-source-card="source.id">
      <div class="head">
        <h3>{{ source.name }}</h3>
        <UiBadge tone="brand">{{ count }} {{ t('条','refs') }}</UiBadge>
      </div>
      <div class="credit">{{ source.author }} · {{ source.license }}</div>
      <div class="topics"><span v-for="name in topics" :key="name">{{ name }}</span></div>
      <p>{{ source.coverage[lang] }}</p>
      <div class="foot">
        <UiButton variant="secondary" :data-browse-source="source.id" @click="emit('browse',source.id)">
          {{ t('浏览该来源全部条目','Browse all references') }} →
        </UiButton>
      </div>
    </article>
  </div>
</template>

<style scoped>
.head,.topics { display:flex; flex-wrap:wrap; align-items:center; gap:.4rem }
.head { justify-content:space-between }
.credit,p { color:var(--ui-text-secondary); font-size:.85rem }
.topics span { font-size:.78rem; padding:.2rem .45rem; background:var(--wash); border-radius:.3rem }
.foot { margin-top:auto; padding-top:.5rem }
</style>
