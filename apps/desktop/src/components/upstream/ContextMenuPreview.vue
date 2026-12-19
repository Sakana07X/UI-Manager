<script setup lang="ts">
import { ref } from 'vue'
import { ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const options = [t('置顶','Pin'),t('收藏','Favorite'),t('归档','Archive')]
const selected = ref('')
const open = ref(false)
</script>

<template>
  <ContextMenuRoot v-model:open="open">
    <ContextMenuTrigger as="button" type="button" class="reka-context-trigger" aria-haspopup="menu" :aria-expanded="open"
      @click="open=true" @keydown.shift.f10.prevent="open=true" @keydown.context-menu.prevent="open=true">
      {{ t('设计稿','Design file') }} <span aria-hidden="true">···</span>
    </ContextMenuTrigger>
    <output>{{ selected || t('未选择操作','No action selected') }}</output>
    <ContextMenuPortal>
      <ContextMenuContent class="reka-contextmenu-preview" :side-offset="6" :collision-padding="12" :aria-label="t('设计稿','Design file')">
        <ContextMenuItem v-for="item in options" :key="item" class="choice" @select="selected=item">
          {{ item }} <span v-if="item===selected" aria-hidden="true">✓</span>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>

<style scoped>
:global(.reka-context-trigger) { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; padding:.65rem 1rem; border:0; border-radius:var(--ui-control-radius,.55rem); color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight); font:inherit; font-weight:600; cursor:pointer }
:global(.reka-context-trigger:is(:hover,:focus-visible,:active)) { background:var(--ui-brand-hover,Highlight) }
:global(.reka-contextmenu-preview) { box-sizing:border-box; z-index:25; max-inline-size:calc(100vw - 2rem); padding:1rem; border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem; background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); box-shadow:var(--shadow-float,0 8px 24px color-mix(in srgb,CanvasText 12%,transparent)); line-height:1.5 }
:global(.reka-contextmenu-preview) { padding:.35rem; min-inline-size:12rem }
.choice { display:flex; justify-content:space-between; align-items:center; gap:1rem; padding:.65rem .8rem; border-radius:.45rem; cursor:pointer }
.choice[data-highlighted] { background:var(--ui-brand,Highlight); color:var(--ui-text-inverse,HighlightText); outline-offset:-2px }
output { font-size:.875rem; color:var(--ui-text-secondary,CanvasText) }
</style>
