<script setup lang="ts">
import { computed } from 'vue'
import { activeIndex, navigate } from './roving'
import type { Choice } from './types'
const props = defineProps<{ label: string; options: Choice[] }>()
const value = defineModel<string>({ required: true })
const active = computed(() => activeIndex(props.options, value.value))
function choose(i: number) { value.value = props.options[i]!.value }
</script>

<template>
  <div class="uic uic-segment" role="radiogroup" :aria-label="label"
    @keydown="navigate($event, options, active, choose)">
    <button v-for="(item, i) in options" :key="item.value" type="button" role="radio"
      :aria-checked="value === item.value" :tabindex="i === active ? 0 : -1"
      :disabled="item.disabled" @click="choose(i)">{{ item.label }}</button>
  </div>
</template>
