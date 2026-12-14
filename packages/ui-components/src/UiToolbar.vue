<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { rovingIndex } from './roving'

const { orientation = 'horizontal' } = defineProps<{ label: string; orientation?: 'horizontal' | 'vertical' }>()
const bar = useTemplateRef('bar')
let current: HTMLElement | undefined
let observer: MutationObserver

function sync() {
  const visible = bar.value!.getClientRects().length > 0
  const items = [...bar.value!.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]')]
  const enabled = items.filter(item => !item.matches(':disabled, [aria-disabled=true], [type=hidden]') &&
    !item.closest('[hidden], [inert]') && (!visible || item.getClientRects().length))
  current = enabled.find(item => item === document.activeElement) ??
    enabled.find(item => item === current) ?? enabled[0]
  for (const item of items) {
    const index = item === current ? 0 : -1
    if (item.getAttribute('tabindex') !== String(index)) item.tabIndex = index
  }
  return enabled
}

function move(event: KeyboardEvent) {
  const items = sync()
  if (!current || event.target !== current) return
  const index = rovingIndex(event, items.length, items.indexOf(current), orientation === 'vertical')
  if (index !== undefined) items[index]!.focus()
}

onMounted(() => {
  sync()
  observer = new MutationObserver(sync)
  observer.observe(bar.value!, { childList: true, subtree: true,
    attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'inert', 'style', 'class'] })
})
onBeforeUnmount(() => observer.disconnect())
</script>

<template>
  <div ref="bar" class="uic uic-toolbar" role="toolbar" :aria-label="label" :aria-orientation="orientation"
    @keydown="move" @focusin="sync">
    <slot />
  </div>
</template>
