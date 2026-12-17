<script setup lang="ts">
import { UiCard } from '@ui-manager/components'
import SourcesLayout from '../ui-gen/sources.layout.vue'
import PrivateAssets from '../components/PrivateAssets.vue'
import SourceCatalog from '../components/SourceCatalog.vue'
import { t } from '../preferences'
</script>

<template>
  <h1 class="intro">{{ t('私有库与来源','Private library & sources') }}</h1>
  <SourcesLayout>
    <template #private-intake>
      <UiCard>
        <h2>{{ t('私有素材收录','Private imports') }}</h2>
        <PrivateAssets />
      </UiCard>
    </template>
    <template #official-sources>
      <UiCard>
        <h2>{{ t('官方来源与许可','Sources & licenses') }}</h2>
        <SourceCatalog />
      </UiCard>
    </template>
  </SourcesLayout>
</template>
