<script setup lang="ts">
import { RadioGroupRoot, RadioGroupItem, RadioGroupIndicator } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const intervals = [1,5,15]
</script>

<template>
  <RadioGroupRoot class="group" default-value="5" :aria-label="t('自动保存','Autosave interval')">
    <strong>{{ t('自动保存','Autosave') }}</strong>
    <label v-for="minutes in intervals" :key="minutes">
      <RadioGroupItem class="circle" :value="String(minutes)"><RadioGroupIndicator class="dot" /></RadioGroupItem>
      {{ english ? 'Every '+minutes+(minutes===1?' minute':' minutes') : '每 '+minutes+' 分钟' }}
    </label>
  </RadioGroupRoot>
</template>

<style scoped>
.group { width:min(100%,16rem) }
label { display:flex; align-items:center; gap:.75rem; min-height:2.75rem; cursor:pointer }
.circle { display:grid; place-items:center; padding:0; border:1px solid var(--ui-text-secondary,ButtonBorder); background:var(--ui-bg-surface,Canvas); width:1.35rem; aspect-ratio:1; border-radius:50%; cursor:pointer }
.dot { width:.8rem; aspect-ratio:1; border-radius:50%; background:var(--ui-brand,Highlight) }
</style>
