<script setup lang="ts">
import { ref } from 'vue'
import { ToggleGroupRoot, ToggleGroupItem } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const align = ref('center')
const choices = { left:t('居左','Left'), center:t('居中','Center'), right:t('居右','Right') }
</script>

<template>
  <div class="stack">
    <ToggleGroupRoot v-model="align" type="single" class="group" :aria-label="t('文字对齐','Text alignment')">
      <ToggleGroupItem v-for="(label,key) in choices" :key="label" :value="key" class="item">{{ label }}</ToggleGroupItem>
    </ToggleGroupRoot>
    <p :class="align">{{ t('文字预览','Sample text') }}</p>
  </div>
</template>

<style scoped>
.stack { display:grid; justify-items:center; gap:.85rem; width:min(100%,20rem) }
.group { display:flex; padding:.25rem; background:var(--ui-bg-surface,Canvas); border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.7rem }
.item { font:inherit; color:inherit; background:transparent; border:0; border-radius:.45rem; padding:.6rem .85rem; cursor:pointer }
.item[data-state=on] { background:var(--ui-brand,Highlight); color:var(--ui-text-inverse,HighlightText) }
p { margin:0; width:100% }
.center { text-align:center }
.right { text-align:right }
</style>
