<script setup lang="ts">
import { useId } from 'vue'
import type { Choice } from './types'
defineProps<{ label: string; options: Choice[]; hint?: string; error?: string }>()
defineOptions({ inheritAttrs: false })
const value = defineModel<string>({ required: true })
const uid = useId()
</script>

<template>
  <div class="uic uic-field">
    <label :for="uid" >{{ label }}</label>
    <select v-bind="$attrs" :id="uid" v-model="value"
      :aria-invalid="error ? 'true' : undefined" :aria-describedby="error || hint ? uid + '-help' : undefined">
      <option v-for="item in options" :key="item.value" :disabled="item.disabled" :value="item.value">
        {{ item.label }}
      </option>
    </select>
    <small :id="uid + '-help'" :class="{ 'uic-error': error }" aria-live="polite">{{ error || hint }}</small>
  </div>
</template>
