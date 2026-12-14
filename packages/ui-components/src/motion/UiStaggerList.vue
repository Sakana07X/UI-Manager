<script setup lang="ts" generic="T extends { id: string | number }">
import { computed, shallowRef, watch } from 'vue'
import type { MotionLevel } from './motion'
const props = withDefaults(defineProps<{ items: readonly T[]; level?: MotionLevel }>(), {
  level: 'subtle',
})
defineSlots<{default(props: { item: T; index: number }): unknown}>()

const keys = computed(() => props.items.map(item => item.id))
const replay = shallowRef(true)
const delay = shallowRef(new Map<string | number, number>())
watch(keys, (next, previous) => {
  const prior = new Set(previous)
  if (new Set(next).size !== next.length) throw new Error('UiStaggerList requires unique item ids')
  // An all-new page must not replay the entire reveal. Reorders use stable keys.
  const pageChanged = prior.size > 0 && !next.some(key => prior.has(key))
  replay.value = !pageChanged
  const offsets = new Map<string | number, number>()
  for (const key of next) {
    if (!prior.has(key)) offsets.set(key, pageChanged ? 0 : Math.min(offsets.size * 40, 300))
  }
  delay.value = offsets
}, { immediate: true })
</script>

<template>
  <TransitionGroup tag="ul" name="uim-item" :css="replay && level !== 'none'" appear class="uim-list" :data-motion="level">
    <li v-for="(item, index) in items" :key="item.id"
      :style="{ '--uim-delay': (delay.get(item.id) ?? 0) + 'ms' }">
      <slot :item="item" :index="index" />
    </li>
  </TransitionGroup>
</template>
