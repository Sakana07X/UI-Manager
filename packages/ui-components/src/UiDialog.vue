<script setup lang="ts">
import { useModal } from './modal'
withDefaults(defineProps<{ title: string; closeLabel?: string }>(), { closeLabel: '关闭' })
defineSlots<{ default?(): unknown; footer?(): unknown }>()
const open = defineModel<boolean>('open', { required: true })
const { titleId, close, closed } = useModal(open)
</script>

<template>
  <dialog ref="dialog" class="uic uic-modal uic-dialog" :aria-labelledby="titleId" @close="closed" @cancel.prevent="close">
    <header><h2 :id="titleId">{{ title }}</h2>
      <button type="button" :aria-label="closeLabel" @click="close">×</button>
    </header>
    <div class="uic-body"><slot /></div>
    <footer v-if="$slots.footer"><slot name="footer" /></footer>
  </dialog>
</template>
