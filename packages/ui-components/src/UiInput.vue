<script setup lang="ts">
import { useId } from 'vue'
import type { InputType } from './types'
withDefaults(defineProps<{
  label: string; type?: InputType; hideLabel?: boolean; hint?: string; error?: string
}>(), { type: 'text' })
defineOptions({ inheritAttrs: false })
const value = defineModel<string>({ required: true })
const uid = useId()
</script>

<template>
  <div class="uic uic-field">
    <label :for="uid" :class="{ 'uic-sr': hideLabel }">{{ label }}</label>
    <input v-bind="$attrs" :id="uid" v-model="value"
      :aria-invalid="error ? 'true' : undefined" :aria-describedby="error || hint ? uid + '-help' : undefined" :type="type">
    <small :id="uid + '-help'" :class="{ 'uic-error': error }" aria-live="polite">{{ error || hint }}</small>
  </div>
</template>
