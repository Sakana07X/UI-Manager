<script setup lang="ts">
import type { Crumb } from './types'
withDefaults(defineProps<{ items: Crumb[]; label?: string }>(), { label: '当前位置' })
</script>

<template>
  <nav class="uic uic-crumbs" :aria-label="label">
    <ol>
      <li v-for="(item, i) in items" :key="item.href || item.label">
        <span v-if="i" aria-hidden="true">/</span>
        <a v-if="i < items.length - 1 && item.href" :href="item.href">{{ item.label }}</a>
        <span v-else :aria-current="i === items.length - 1 ? 'page' : undefined">{{ item.label }}</span>
      </li>
    </ol>
  </nav>
</template>
