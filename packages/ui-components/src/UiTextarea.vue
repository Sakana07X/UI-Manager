<script setup lang="ts">
import { useId } from 'vue'
defineProps<{ label: string; hideLabel?: boolean; hint?: string; error?: string; maxlength?: number }>()
defineOptions({ inheritAttrs: false })
const value = defineModel<string>({ required: true })
const uid = useId()
</script>

<template>
  <div class="uic uic-field">
    <label :for="uid" :class="{ 'uic-sr': hideLabel }">{{ label }}</label>
    <textarea v-bind="$attrs" :id="uid" v-model="value"
      :aria-invalid="error ? 'true' : undefined" :aria-describedby="error || hint ? uid + '-help' : undefined" :maxlength="maxlength"></textarea>
    <small v-if="maxlength !== undefined">{{ value.length }} / {{ maxlength }}</small>
    <small :id="uid + '-help'" :class="{ 'uic-error': error }" aria-live="polite">{{ error || hint }}</small>
  </div>
</template>
