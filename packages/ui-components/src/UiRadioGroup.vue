<script setup lang="ts">
import { useId } from 'vue'
import type { Choice } from './types'
defineProps<{ label: string; name?: string; options: Choice[] }>()
const value = defineModel<string>({ required: true })
const uid = useId()
</script>

<template>
  <fieldset class="uic uic-radios">
    <legend>{{ label }}</legend>
    <label v-for="item in options" :key="item.value" class="uic-check">
      <input type="radio" :name="name || uid" :value="item.value" v-model="value" :disabled="item.disabled">
      <span>{{ item.label }}</span>
    </label>
  </fieldset>
</template>
