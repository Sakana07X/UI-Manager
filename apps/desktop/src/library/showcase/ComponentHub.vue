<script setup lang="ts">
import { ref, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import UpstreamPanel from '../../components/upstream/UpstreamPanel.vue'
import { t } from '../../preferences'
import { builtins, useSelection } from './BuiltinCatalog'
import BuiltinGallery from './BuiltinGallery.vue'

import WidgetGallery from './WidgetGallery.vue'
import MotionDirectory from '../motion/MotionDirectory.vue'

const props = defineProps<{ initial:string; disabled:boolean }>()
const emit = defineEmits<{ back:[] }>()
const combo = props.initial==='Combobox'
const section = ref(props.initial && !combo ? 'widgets' : 'reka')
const selection = useSelection()
const expanded = ref(false)
const collection = ref<HTMLElement>()
watch(collection, root => {
  const linked = root?.querySelector<HTMLElement>('[data-linked]')
  linked?.querySelector<HTMLButtonElement>('[data-open-widget],[data-load-preset]')?.focus({preventScroll:true})
  linked?.scrollIntoView({block:'center'})
}, {flush:'post'})
</script>

<template>
  <nav data-component-hub :aria-label="t('组件分区','Component sections')">
    <UiButton v-for="(label, id) in {
      reka:t('上游组件库','Upstream components')+' · 20',
      widgets:t('原版微件与动效','Original widgets & motion')
    }" :key="id" :data-hub-section="id" :aria-pressed="section===id"
      :variant="section===id ? 'primary' : 'quiet'" @click="section=id">{{ label }}</UiButton>
  </nav>
  <template v-if="section==='reka'">
    <UpstreamPanel :selection="selection" :disabled="disabled" :initial="combo?'Combobox':undefined" @back="emit('back')" />
    <details data-compiler-reference :open="expanded" @toggle="expanded=($event.target as HTMLDetailsElement).open">
      <summary>{{ t('编译器内置最小零依赖原语（'+builtins.length+' 项 · 仅供模板生成参考）',
        'Built-in minimal zero-dependency compiler primitives ('+builtins.length+' · template reference)') }}</summary>
      <BuiltinGallery v-if="expanded" :selection="selection" />
    </details>
  </template>
  <div v-else ref="collection" @keydown.esc="initial && !combo && !$event.defaultPrevented && emit('back')">
    <WidgetGallery :initial="initial" @back="emit('back')" />
    <MotionDirectory :selection="selection" :initial="initial" @back="emit('back')" />
  </div>
</template>

<style scoped>
[data-component-hub] ~ div :deep(article[data-linked]) { border-color:var(--ui-brand); background:var(--accent-wash) }
summary { padding-block:1.2rem; font-weight:600; color:var(--ui-text-secondary); border-top:1px solid var(--rule); cursor:pointer }
nav { display:flex; gap:.35rem; flex-wrap:wrap; padding-block:.6rem; border-top:1px solid var(--rule) }
@container (width < 30rem) {
  nav { display:grid; grid-template-columns:minmax(0,1fr) }
}
</style>
