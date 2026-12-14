<script setup lang="ts">
import { ref } from 'vue'
import { UiCollapse, UiPresence, UiStaggerList, UiSwitch, type MotionLevel } from '@ui-manager/components/motion'

const level = ref<MotionLevel>('expressive')
const trigger = ref<HTMLButtonElement>()
const open = ref(false)
const visible = ref(false)
const panel = ref(1)
const items = ref(Array.from({length: 10}, (_, id) => ({id})))
const strategies = ['sequential', 'grid-stack', 'spatial'] as const
</script>

<template>
  <main>
    <button ref="trigger" aria-controls="filters" :aria-expanded="open" @click="open = !open">Filters</button>
    <UiCollapse id="filters" :open="open" :trigger="trigger" :level="level">
      <button @click="open = false">Apply filters</button>
    </UiCollapse>
    <button :aria-expanded="visible" @click="visible = !visible">Hint</button>
    <UiPresence :show="visible" :level="level"><span role="status">Stored locally</span></UiPresence>
    <button @click="panel++">Next</button>
    <button @click="panel--">Back</button>
    <UiSwitch v-for="strategy in strategies" :key="strategy" :state-key="panel"
      :strategy="strategy" :level="level" :direction="panel > 1 ? 'forward' : 'backward'">
      <button>Step {{ panel }}</button>
    </UiSwitch>
    <button @click="items.reverse()">Reverse</button>
    <button @click="items = items.map(({id}) => ({id: id + 10}))">Page</button>
    <button @click="level = 'none'">Disable motion</button>
    <UiStaggerList :items="items" :level="level" #default="{ item }">
      <button>Item {{ item.id }}</button>
    </UiStaggerList>
  </main>
</template>
