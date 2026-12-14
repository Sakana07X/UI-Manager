<script setup lang="ts">
import { useTemplateRef, watchPostEffect } from 'vue'
import { useModal } from './modal'
withDefaults(defineProps<{
  title: string; description?: string; confirmLabel?: string; cancelLabel?: string
}>(), { confirmLabel: '确认', cancelLabel: '取消' })
defineSlots<{ default?(): unknown }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()
const open = defineModel<boolean>('open', { required: true })
const { titleId, close, closed } = useModal(open)
const cancel = useTemplateRef<HTMLButtonElement>('cancel')
watchPostEffect(() => {
  if (open.value) cancel.value?.focus()
})
function finish(confirmed: boolean) {
  if (!open.value) return
  close()
  if (confirmed) emit('confirm')
  else emit('cancel')
}
</script>

<template>
  <dialog ref="dialog" class="uic uic-modal" role="alertdialog" :aria-labelledby="titleId"
    :aria-describedby="titleId + '-description'" @close="closed" @cancel.prevent="finish(false)">
    <h2 :id="titleId">{{ title }}</h2>
    <div :id="titleId + '-description'" class="uic-body"><slot>{{ description }}</slot></div>
    <footer>
      <button ref="cancel" type="button" @click="finish(false)">{{ cancelLabel }}</button>
      <button type="button" class="uic-button" data-variant="danger" @click="finish(true)">{{ confirmLabel }}</button>
    </footer>
  </dialog>
</template>
