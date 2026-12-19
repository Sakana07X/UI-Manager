<script setup lang="ts">
import { ref } from 'vue'

type Config = { kind:string; duration:number; english:boolean; variables:Record<string,string|number> }
const props = defineProps<{ config:Config }>()
const on = ref(false)
const count = ref(0)
const labels:Record<string,string[]> = {
  press:['点按','Press'], card:['卡片入场','Reveal card'], drawer:['滑入详情','Slide in'],
}
</script>

<template>
  <div class="playable" :data-demo="props.config.kind" :data-static="!props.config.duration" :style="props.config.variables">
    <button v-if="props.config.kind==='switch'" type="button" role="switch" :aria-checked="on"
      :aria-label="props.config.english?'Switch':'开关'" @click="on=!on">
      <span class="track"><i>{{ on?'✓':'○' }}</i></span>{{ props.config.english?(on?'On':'Off'):(on?'开':'关') }}
    </button>
    <button v-else type="button" :aria-pressed="on" @click="on=!on; count++">
      <span :key="count" :class="{ replay:count }">{{ labels[props.config.kind]?.[props.config.english?1:0] }} {{ on?'✓':'↗' }}</span>
    </button>
  </div>
</template>

<style scoped src="./index.css"></style>
