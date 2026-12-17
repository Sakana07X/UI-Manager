<script setup lang="ts">
import { UiCard } from '@ui-manager/components'
import SourcesLayout from '../ui-gen/sources.layout.vue'
import PrivateAssets from '../components/PrivateAssets.vue'
import SourceCatalog from '../components/SourceCatalog.vue'
import ToolIcon from '../components/ToolIcon.vue'
import { t } from '../preferences'
</script>

<template>
  <h1 class="intro">{{ t('私有库与来源','Private library & sources') }}</h1>
  <SourcesLayout :class="$style.page" :slot-class="{ 'private-intake': $style.column, 'official-sources': $style.column }">
    <template #private-intake>
      <UiCard class="source-card">
        <h2><ToolIcon name="folder" />{{ t('私有素材收录','Private imports') }}</h2>
        <PrivateAssets />
      </UiCard>
    </template>
    <template #official-sources>
      <UiCard class="source-card">
        <h2><ToolIcon name="library" />{{ t('官方来源与许可','Sources & licenses') }}</h2>
        <SourceCatalog />
      </UiCard>
    </template>
  </SourcesLayout>
</template>

<style module>
@media (640px <= width < 1024px) {
  .page .column { grid-column:span var(--phone) }
}
</style>

<style scoped>
h2 { display:flex; align-items:center; gap:.5rem }
.source-card { grid-template-rows:auto 1fr }
@media (min-width:1024px) {
  .source-card { block-size:100%; grid-template-rows:auto minmax(0,1fr) }
}
</style>
