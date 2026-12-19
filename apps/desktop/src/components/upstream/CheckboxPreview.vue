<script setup lang="ts">
import { ref, computed } from 'vue'
import { CheckboxRoot, CheckboxIndicator } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const choices = [t('图片','Images'),t('文档','Documents')]
const checked = ref([true,false])
const all = computed(() => checked.value.every(Boolean) || (checked.value.some(Boolean) ? 'indeterminate' : false))
</script>

<template>
  <div role="group" :aria-label="t('导出内容','Export contents')">
    <label>
      <CheckboxRoot class="box" :model-value="all" @update:model-value="checked.fill($event===true)">
        <CheckboxIndicator>{{ all==='indeterminate' ? '−' : '✓' }}</CheckboxIndicator>
      </CheckboxRoot>{{ t('全选','Select all') }}
    </label>
    <label v-for="(name,i) in choices" :key="name">
      <CheckboxRoot v-model="checked[i]" class="box"><CheckboxIndicator>✓</CheckboxIndicator></CheckboxRoot>{{ name }}
    </label>
  </div>
</template>

<style scoped>
label { display:flex; align-items:center; gap:.75rem; min-height:2.6rem; cursor:pointer }
label:first-child { font-weight:650; border-bottom:1px solid var(--ui-border-default,ButtonBorder) }
.box { display:grid; place-items:center; width:1.4rem; height:1.4rem; padding:0; border-radius:.35rem; border:1px solid var(--ui-text-secondary,ButtonBorder); background:var(--ui-bg-surface,Canvas); cursor:pointer }
.box:not([data-state=unchecked]) { background:var(--ui-brand,Highlight); color:var(--ui-text-inverse,HighlightText); border-color:transparent }
</style>
