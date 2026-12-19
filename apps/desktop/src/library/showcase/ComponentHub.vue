<script setup lang="ts">
import { ref } from 'vue'
import { UiButton } from '@ui-manager/components'
import UpstreamPanel from '../../components/upstream/UpstreamPanel.vue'
import { t } from '../../preferences'
import { builtins, useSelection } from './BuiltinCatalog'
import BuiltinGallery from './BuiltinGallery.vue'

import WidgetGallery from './WidgetGallery.vue'
import MotionCompare from '../../components/MotionCompare.vue'
import MotionDirectory from '../motion/MotionDirectory.vue'

const props = defineProps<{ initial:string; disabled:boolean }>()
const emit = defineEmits<{ back:[] }>()
const combo = props.initial==='Combobox'
const section = ref(props.initial && !combo ? 'motion' : 'reka')
const selection = useSelection()
const expanded = ref(false)
</script>

<template>
  <nav data-component-hub :aria-label="t('组件分区','Component sections')">
    <UiButton v-for="(label, id) in {
      reka:t('上游组件库','Upstream components')+' · 20',
      widgets:t('MIT 可玩微件','MIT widgets'),
      motion:t('动效对照与目录','Motion & directory')
    }" :key="id" :data-hub-section="id" :aria-pressed="section===id"
      :variant="section===id ? 'primary' : 'quiet'" @click="section=id">{{ label }}</UiButton>
  </nav>
  <WidgetGallery v-if="section==='widgets'" />
  <template v-else-if="section==='reka'">
    <UpstreamPanel :selection="selection" :disabled="disabled" :initial="combo?'Combobox':undefined" @back="emit('back')" />
    <details data-compiler-reference :open="expanded" @toggle="expanded=($event.target as HTMLDetailsElement).open">
      <summary>{{ t('编译器内置最小零依赖原语（'+builtins.length+' 项 · 仅供模板生成参考）',
        'Built-in minimal zero-dependency compiler primitives ('+builtins.length+' · template reference)') }}</summary>
      <BuiltinGallery v-if="expanded" :selection="selection" />
    </details>
  </template>
  <template v-else>
    <MotionCompare :disabled="disabled" :initial="combo?'':initial" @back="emit('back')" />
    <MotionDirectory :selection="selection" />
  </template>
</template>

<style scoped>
summary { padding-block:1.2rem; font-weight:600; color:var(--ui-text-secondary); border-top:1px solid var(--rule); cursor:pointer }
nav { display:flex; gap:.35rem; flex-wrap:wrap; padding-block:.6rem; border-top:1px solid var(--rule) }
@container (width < 30rem) {
  nav { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)) }
  [data-hub-section=reka] { grid-column:1/-1 }
}
</style>
