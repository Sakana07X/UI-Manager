<script setup lang="ts">
import { useId } from 'vue'
import type { Tab } from './types'
defineProps<{ items: Tab[] }>()
defineSlots<{ panel?(props: { item: Tab }): unknown }>()
const value = defineModel<string>({ required: true })
const uid = useId()
</script>

<template>
  <div class="uic uic-accordion">
    <div v-for="(item, i) in items" :key="item.value">
      <h3><button :id="uid + '-b' + i" type="button" :aria-expanded="value === item.value"
        :aria-controls="uid + '-p' + i" :disabled="item.disabled"
        @click="value = value === item.value ? '' : item.value">
        {{ item.label }}<span aria-hidden="true">{{ value === item.value ? '−' : '+' }}</span>
      </button></h3>
      <div :id="uid + '-p' + i" :hidden="value !== item.value" :aria-labelledby="uid + '-b' + i">
        <slot name="panel" :item="item">{{ item.content }}</slot>
      </div>
    </div>
  </div>
</template>
