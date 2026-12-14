import { onBeforeUnmount, useTemplateRef, useId, watchPostEffect, type Ref } from 'vue'

export function useModal(open: Ref<boolean>) {
  const dialog = useTemplateRef<HTMLDialogElement>('dialog')
  const titleId = useId()
  const close = () => { open.value = false }
  const closed = () => {
    // A queued close event from a quick reopen must not close the new dialog.
    if (!dialog.value?.open && open.value) close()
  }
  watchPostEffect(() => {
    const node = dialog.value
    if (!node) return
    if (open.value && !node.open) node.showModal()
    if (!open.value && node.open) node.close()
  })
  onBeforeUnmount(() => dialog.value?.close())
  return { titleId, close, closed }
}
