<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ label: string }>()
const open = defineModel<boolean>('open', { default: false })
const panelId = useId()
</script>

<template>
  <div class="uic uic-disclosure">
    <button type="button" :aria-expanded="open" :aria-controls="panelId" @click="open = !open">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
        <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" />
      </svg>
      {{ label }}
    </button>
    <div :id="panelId" v-show="open"><slot /></div>
  </div>
</template>
