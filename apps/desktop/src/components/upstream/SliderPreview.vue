<script setup lang="ts">
import { ref } from 'vue'
import { SliderRoot, SliderTrack, SliderRange, SliderThumb } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const opacity = ref([65])
</script>

<template>
  <div class="stack">
    <header>{{ t('透明度','Opacity') }} <output>{{ opacity[0] }}%</output></header>
    <SliderRoot v-model="opacity" class="slider" :max="100" :step="1">
      <SliderTrack class="track"><SliderRange class="range" /></SliderTrack>
      <SliderThumb class="thumb" :aria-label="t('透明度','Opacity')" :aria-valuetext="opacity[0]+'%'" />
    </SliderRoot>
    <div class="sample" :style="{opacity:opacity[0]! / 100}" />
  </div>
</template>

<style scoped>
.stack { display:grid; justify-items:center; gap:.85rem; width:min(100%,20rem) }
header { display:flex; width:100%; justify-content:space-between; font-weight:600; font-variant-numeric:tabular-nums }
.slider { display:flex; align-items:center; position:relative; width:100%; height:2.5rem; touch-action:none; cursor:pointer }
.track { position:relative; flex:1; height:.45rem; background:var(--ui-border-default,ButtonBorder); border-radius:1rem }
.range { position:absolute; height:100%; background:var(--ui-brand,Highlight); border-radius:inherit }
.thumb { display:block; width:1rem; height:1rem; background:var(--ui-bg-surface,Canvas); border:3px solid var(--ui-brand,Highlight); border-radius:50%; box-shadow:var(--shadow-sm) }
.thumb:focus { outline:2px solid var(--ui-brand,Highlight); outline-offset:3px }
.sample { width:100%; height:2.5rem; border-radius:.5rem; background:var(--ui-brand,Highlight) }
</style>
