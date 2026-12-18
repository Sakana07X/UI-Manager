<script setup lang="ts">
import { ref } from 'vue'
import { UiButton } from '@ui-manager/components'
import UpstreamPanel from '../../components/upstream/UpstreamPanel.vue'
import { t } from '../../preferences'
import { builtins, useSelection } from './BuiltinCatalog'
import BuiltinGallery from './BuiltinGallery.vue'
import PatternGallery from './PatternGallery.vue'

import WidgetGallery from './WidgetGallery.vue'
import InteractivePilots from '../pilots/InteractivePilots.vue'
import MotionCompare from '../../components/MotionCompare.vue'
import MotionDirectory from '../motion/MotionDirectory.vue'

const props = defineProps<{ initial:string; disabled:boolean }>()
const emit = defineEmits<{ back:[] }>()
const combo = props.initial==='Combobox'
const section = ref(combo ? 'reka' : props.initial ? 'motion' : 'widgets')
const selection = useSelection()
</script>

<template>
  <nav data-component-hub :aria-label="t('组件分区','Component sections')">
    <UiButton v-for="(label, id) in {
      widgets:t('MIT 可玩微件','MIT widgets'),
      reka:t('上游原语','Primitives')+' · Reka UI',
      builtin:t('内置组件','Built-in')+' · '+builtins.length,
      templates:t('交互模板','Templates')+' · 3',
      motion:t('动效对照与目录','Motion & directory')
    }" :key="id" :data-hub-section="id" :aria-pressed="section===id"
      :variant="section===id ? 'primary' : 'quiet'" @click="section=id">{{ label }}</UiButton>
  </nav>
  <WidgetGallery v-if="section==='widgets'" />
  <template v-else-if="section==='reka'">
    <UpstreamPanel :initial="combo?'Combobox':undefined" @back="emit('back')" />
    <PatternGallery :selection="selection" />
  </template>
  <BuiltinGallery v-else-if="section==='builtin'" :selection="selection" />
  <InteractivePilots v-else-if="section==='templates'" :disabled="disabled" />
  <template v-else>
    <MotionCompare :disabled="disabled" :initial="combo?'':initial" @back="emit('back')" />
    <MotionDirectory :selection="selection" />
  </template>
</template>

<style scoped>
nav { display:flex; gap:.35rem; flex-wrap:wrap; padding-block:.6rem; border-top:1px solid var(--rule) }
@container (width < 30rem) {
  nav { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)) }
  [data-hub-section=widgets] { grid-column:1/-1 }
}
</style>
