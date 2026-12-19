<script setup lang="ts">
import { ref } from 'vue'
import { ProgressRoot, ProgressIndicator } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const value = ref<number|null>(50)
function advance() {
  value.value = value.value===100 ? null : (value.value ?? 0)+25
}
</script>

<template>
  <div class="stack">
    <header>{{ t('导出','Export') }}
      <output>{{ value===null ? t('准备中','Preparing') : value===100 ? t('已完成','Complete') : value+'%' }}</output>
    </header>
    <ProgressRoot class="track" :model-value="value" :max="100" :aria-label="t('导出进度','Export progress')">
      <ProgressIndicator class="fill" :style="{width:(value ?? 100)+'%'}" />
    </ProgressRoot>
    <button type="button" class="action" @click="advance">
      {{ value===100 ? t('重新开始','Restart') : t('下一步','Next step') }}
    </button>
  </div>
</template>

<style scoped>
.stack { display:grid; justify-items:center; gap:.85rem; width:min(100%,20rem) }
.action { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; padding:.65rem 1rem; border:0; border-radius:var(--ui-control-radius,.55rem); color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight); font:inherit; font-weight:600; cursor:pointer }
.action:hover,.action:focus-visible,.action:active { background:var(--ui-brand-hover,Highlight) }
header { display:flex; justify-content:space-between; width:100%; font-weight:600 }
.track { width:100%; background:var(--ui-border-default,ButtonBorder); border-radius:1rem; overflow:hidden }
.fill { height:.6rem; background:var(--ui-brand,Highlight) }
.fill[data-state=indeterminate] { background:repeating-linear-gradient(120deg,var(--ui-brand,Highlight) 0 4px, transparent 4px 8px) }
</style>
