<script setup lang="ts">
defineOptions({ inheritAttrs: false })
defineProps<{ label: string; disabled?: boolean; indeterminate?: boolean }>()
const value = defineModel<boolean>({ required: true })
</script>

<template>
  <label class="uic uic-check">
    <input v-bind="$attrs" type="checkbox" :indeterminate="indeterminate" v-model="value" :disabled="disabled">
    <span>{{ label }}</span>
  </label>
</template>
