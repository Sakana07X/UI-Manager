<script setup lang="ts">
import { ref, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import UpstreamPanel from '../../components/upstream/UpstreamPanel.vue'
import { t } from '../../preferences'
import { builtins, patterns, useSelection } from './BuiltinCatalog'
import BuiltinGallery from './BuiltinGallery.vue'
import PatternGallery from './PatternGallery.vue'

const props = defineProps<{ initial?:'Combobox' }>()
const emit = defineEmits<{ back:[] }>()
const section = ref('reka')
const selection = useSelection()
watch(() => props.initial, initial => { if (initial) section.value = 'reka' })
</script>

<template>
  <nav data-component-hub :aria-label="t('组件分区','Component sections')">
    <UiButton v-for="(label, id) in {
      reka:t('上游实景原语','Live primitives')+' · Reka UI',
      builtin:t('内置组件画廊','Built-in gallery')+' · '+builtins.length,
      patterns:t('多源交互模式','Interaction patterns')+' · '+patterns.length
    }" :key="id" :data-hub-section="id" :aria-pressed="section===id"
      :variant="section===id ? 'primary' : 'quiet'" @click="section=id">{{ label }}</UiButton>
  </nav>
  <UpstreamPanel v-if="section==='reka'" :initial="initial" @back="emit('back')" />
  <BuiltinGallery v-else-if="section==='builtin'" :selection="selection" />
  <PatternGallery v-else :selection="selection" />
</template>

<style scoped>
nav { display:flex; gap:.35rem; flex-wrap:wrap; padding-block:.6rem; border-top:1px solid var(--rule) }
@container (width < 30rem) {
  nav { display:grid; grid-template-columns:1fr 1fr }
  [data-hub-section=reka] { grid-column:1/-1 }
}
</style>
