<script setup lang="ts">
import { ref } from 'vue'
import { PopoverRoot, PopoverTrigger, PopoverPortal, PopoverContent, PopoverClose } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const size = ref(16)
</script>

<template>
  <PopoverRoot>
    <div class="stack">
      <strong :style="{fontSize:size+'px'}">{{ t('阅读预览','Reading preview') }}</strong>
      <PopoverTrigger class="action">{{ t('字号','Type size') }} · {{ size }} px</PopoverTrigger>
    </div>
    <PopoverPortal>
      <PopoverContent class="reka-popover-preview" :side-offset="8" :collision-padding="12" :aria-label="t('字号','Type size')">
        <label>{{ t('字号','Type size') }} · {{ size }} px
          <input v-model.number="size" type="range" min="12" max="30">
        </label>
        <PopoverClose class="action">{{ t('完成','Done') }}</PopoverClose>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style scoped>
.action { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; padding:.65rem 1rem; border:0; border-radius:var(--ui-control-radius,.55rem); color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight); font:inherit; font-weight:600; cursor:pointer }
.action:hover,.action:focus-visible,.action:active { background:var(--ui-brand-hover,Highlight) }
.stack { display:grid; justify-items:center; gap:.85rem; width:min(100%,20rem) }
:global(.reka-popover-preview) { box-sizing:border-box; z-index:25; max-inline-size:calc(100vw - 2rem); padding:1rem; border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem; background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); box-shadow:var(--shadow-float,0 8px 24px color-mix(in srgb,CanvasText 12%,transparent)); line-height:1.5 }
:global(.reka-popover-preview) { display:grid; gap:.8rem; width:16rem }
input { display:block; width:100%; margin:.7rem 0; accent-color:var(--ui-brand,Highlight) }
</style>
