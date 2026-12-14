<script setup lang="ts">
defineOptions({ inheritAttrs: false })
defineProps<{ label: string; disabled?: boolean }>()
const value = defineModel<boolean>({ required: true })
</script>

<template>
  <label class="uic uic-check uic-toggle">
    <input v-bind="$attrs" type="checkbox" role="switch" v-model="value" :disabled="disabled">
    <span>{{ label }}</span>
  </label>
</template>
