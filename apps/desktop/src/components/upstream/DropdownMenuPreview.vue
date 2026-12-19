<script setup lang="ts">
import { ref } from 'vue'
import { DropdownMenuRoot, DropdownMenuTrigger, DropdownMenuPortal, DropdownMenuContent, DropdownMenuItem } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const options = [t('最近修改','Last modified'),t('名称','Name'),t('文件大小','File size')]
const selected = ref(options[0]!)
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger class="action">{{ t('排序','Sort by') }} · {{ selected }} <span aria-hidden="true">⌄</span></DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent class="reka-dropdownmenu-preview" :side-offset="6" :collision-padding="12" :aria-label="t('排序','Sort by')">
        <DropdownMenuItem v-for="item in options" :key="item" class="choice" @select="selected=item">
          {{ item }} <span v-if="item===selected" aria-hidden="true">✓</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<style scoped>
.action { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; padding:.65rem 1rem; border:0; border-radius:var(--ui-control-radius,.55rem); color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight); font:inherit; font-weight:600; cursor:pointer }
.action:hover,.action:focus-visible,.action:active { background:var(--ui-brand-hover,Highlight) }
:global(.reka-dropdownmenu-preview) { box-sizing:border-box; z-index:25; max-inline-size:calc(100vw - 2rem); padding:1rem; border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem; background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); box-shadow:var(--shadow-float,0 8px 24px color-mix(in srgb,CanvasText 12%,transparent)); line-height:1.5 }
:global(.reka-dropdownmenu-preview) { padding:.35rem; min-inline-size:12rem }
.choice { display:flex; justify-content:space-between; align-items:center; gap:1rem; padding:.65rem .8rem; border-radius:.45rem; cursor:pointer }
.choice[data-highlighted] { background:var(--ui-brand,Highlight); color:var(--ui-text-inverse,HighlightText); outline-offset:-2px }
</style>
