<script setup lang="ts">
import { useId } from 'vue'
defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{ label: string; min?: number; max?: number; step?: number }>(), {
  min: 0, max: 100, step: 1
})
const uid = useId()
const value = defineModel<number>({ required: true })
</script>

<template>
  <div class="uic uic-progress">
    <label :for="uid">{{ label }}</label><output :for="uid">{{ value }}</output>
    <input v-bind="$attrs" :id="uid" type="range" :min="min" :max="max" :step="step" v-model.number="value">
  </div>
</template>
