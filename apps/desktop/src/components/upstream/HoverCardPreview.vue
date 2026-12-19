<script setup lang="ts">
import { computed } from 'vue'
import { HoverCardRoot, HoverCardTrigger, HoverCardPortal, HoverCardContent } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const bio = computed(() => t('产品设计师 · 12 个公开作品','Product designer · 12 public projects'))
</script>

<template>
  <HoverCardRoot enable-touch :open-delay="180">
    <HoverCardTrigger as="button" class="person" :aria-description="bio">
      <span aria-hidden="true">ML</span> Mia Lin
    </HoverCardTrigger>
    <HoverCardPortal>
      <HoverCardContent class="reka-hovercard-preview" :side-offset="10" :collision-padding="12">
        <strong>Mia Lin</strong><small>{{ bio }}</small>
      </HoverCardContent>
    </HoverCardPortal>
  </HoverCardRoot>
</template>

<style scoped>
:global(.reka-hovercard-preview) { box-sizing:border-box; z-index:25; max-inline-size:calc(100vw - 2rem); padding:1rem; border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem; background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); box-shadow:var(--shadow-float,0 8px 24px color-mix(in srgb,CanvasText 12%,transparent)); line-height:1.5 }
small { display:block; color:var(--ui-text-secondary,CanvasText); font-size:.85rem }
.person { display:flex; align-items:center; gap:.75rem; font:inherit; font-weight:600; background:transparent; color:inherit; border:none; padding:.35rem; cursor:help }
span { display:grid; place-items:center; width:3rem; aspect-ratio:1; border-radius:50%; color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight) }
</style>
