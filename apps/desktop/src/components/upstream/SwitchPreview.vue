<script setup lang="ts">
import { ref } from 'vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const enabled = ref(true)
</script>

<template>
  <label>
    {{ t('桌面通知','Desktop notifications') }}
    <SwitchRoot v-model="enabled" class="track"><SwitchThumb class="thumb" /></SwitchRoot>
  </label>
</template>

<style scoped>
label { display:flex; align-items:center; justify-content:space-between; gap:1rem; font-weight:600; cursor:pointer }
.track { display:flex; width:3.25rem; padding:.25rem; border-radius:2rem; border:none; background:var(--ui-text-secondary,GrayText); cursor:pointer }
.thumb { display:block; width:1.25rem; aspect-ratio:1; background:var(--ui-bg-surface,Canvas); border-radius:50% }
.track[data-state=checked] { background:var(--ui-brand,Highlight); justify-content:end }
.track[data-state=checked] .thumb { background:var(--ui-text-inverse,HighlightText) }
</style>
