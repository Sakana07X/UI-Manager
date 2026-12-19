<script setup lang="ts">
import { ref } from 'vue'
import { TooltipProvider, TooltipRoot, TooltipTrigger, TooltipPortal, TooltipContent } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const pinned = ref(false)
</script>

<template>
  <TooltipProvider :delay-duration="250">
    <TooltipRoot>
      <TooltipTrigger class="action" :aria-pressed="pinned" @click="pinned=!pinned">
        <span aria-hidden="true">{{ pinned ? '★' : '☆' }}</span>{{ t('收藏','Favorite') }}
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent class="reka-tooltip-preview" :side-offset="8">
          {{ pinned ? t('从收藏夹移除','Remove from favorites') : t('添加到收藏夹','Add to favorites') }}
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>

<style scoped>
.action { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; padding:.65rem 1rem; border:0; border-radius:var(--ui-control-radius,.55rem); color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight); font:inherit; font-weight:600; cursor:pointer }
.action:hover,.action:focus-visible,.action:active { background:var(--ui-brand-hover,Highlight) }
:global(.reka-tooltip-preview) { box-sizing:border-box; z-index:25; max-inline-size:calc(100vw - 2rem); padding:1rem; border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem; background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); box-shadow:var(--shadow-float,0 8px 24px color-mix(in srgb,CanvasText 12%,transparent)); line-height:1.5 }
span { font-size:1.35rem; line-height:1 }
:global(.reka-tooltip-preview) { font-size:.875rem; padding:.5rem .8rem }
</style>
