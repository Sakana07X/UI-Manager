<script setup lang="ts">
import { ref } from 'vue'
import MotionCompare from '../../components/MotionCompare.vue'
import { catalog } from '../../components/references'
import { useSelection } from '../showcase/BuiltinCatalog'
import MotionPlayground from './MotionPlayground.vue'
import MotionDirectory from './MotionDirectory.vue'

defineProps<{ disabled:boolean; initial?:string }>()
const emit = defineEmits<{ back:[] }>()
const entries = catalog.entries.filter(entry => entry.kind==='motion' || entry.timing)
const selection = useSelection()
const playground = ref<InstanceType<typeof MotionPlayground>>()
</script>

<template>
  <MotionCompare :disabled="disabled" :initial="initial" @back="emit('back')" />
  <section data-motion-lab>
    <MotionPlayground v-if="entries.length" ref="playground" :entries="entries" :disabled="disabled" :selection="selection" />
    <MotionDirectory :entries="entries" :selection="selection" @load="playground?.load($event)" />
  </section>
</template>

<style scoped>
[data-motion-lab] { display:grid; grid-template-columns:minmax(0,1fr); gap:1.75rem; line-height:1.55; overflow-wrap:anywhere }
</style>
