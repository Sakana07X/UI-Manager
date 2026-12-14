<script setup lang="ts">
import type { ButtonVariant } from './types'
withDefaults(defineProps<{
  variant?: ButtonVariant
  type?: 'submit' | 'reset' | 'button'
  loading?: boolean
  loadingLabel?: string
  successLabel?: string
  success?: boolean
  disabled?: boolean
}>(), { type: 'button', variant: 'primary', loadingLabel: '处理中', successLabel: '已完成' })
defineSlots<{ default(): unknown }>()
const emit = defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
  <button class="uic uic-button" :data-variant="variant" :type="type"
    :disabled="disabled || loading" :aria-busy="loading" @click="emit('click', $event)">
    <span v-if="loading" class="uic-spinner" aria-hidden="true"></span>
    <span v-else-if="success" aria-hidden="true">✓</span>
    <slot />
    <span class="uic-sr" role="status">{{ loading ? loadingLabel : success ? successLabel : '' }}</span>
  </button>
</template>
