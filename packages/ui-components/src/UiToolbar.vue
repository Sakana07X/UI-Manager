<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { rovingIndex } from './roving'

const { orientation = 'horizontal' } = defineProps<{ label: string; orientation?: 'horizontal' | 'vertical' }>()
const bar = useTemplateRef('bar')
let current: HTMLElement | undefined
let observer: MutationObserver
let resize: ResizeObserver

function available(item: HTMLElement) {
  if (item.matches(':disabled, [aria-disabled=true]') || item.closest('[hidden], [inert], [aria-hidden=true]')) return false
  const style = getComputedStyle(item)
  return style.display !== 'none' && style.visibility === 'visible'
}

function sync() {
  const visible = bar.value!.getClientRects().length > 0
  const items = [...bar.value!.querySelectorAll<HTMLElement>('button, a[href], [role="button"], [data-toolbar-item]')]
    .filter(item => !item.isContentEditable && !item.matches('input, select, textarea'))
  const enabled = items.filter(item => available(item) && (!visible || item.getClientRects().length))
  current = enabled.find(item => item === document.activeElement) ??
    enabled.find(item => item === current) ?? enabled[0]
  for (const item of items) {
    const index = item === current ? 0 : -1
    if (item.getAttribute('tabindex') !== String(index)) item.tabIndex = index
  }
  return enabled
}

function move(event: KeyboardEvent) {
  const active = current
  if (!active || event.target !== active) return
  const items = sync()
  const at = items.indexOf(active)
  if (at < 0) return
  const index = rovingIndex(event, items.length, at, orientation === 'vertical')
  if (index !== undefined) items[index]!.focus()
}

onMounted(() => {
  sync()
  observer = new MutationObserver(sync)
  observer.observe(bar.value!, { childList: true, subtree: true,
    attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'aria-hidden', 'inert', 'style', 'class'] })
  resize = new ResizeObserver(sync)
  resize.observe(bar.value!)
})
onBeforeUnmount(() => {
  observer.disconnect()
  resize.disconnect()
})
</script>

<template>
  <div ref="bar" class="uic uic-toolbar" role="toolbar" :aria-label="label" :aria-orientation="orientation"
    @keydown="move" @focusin="sync">
    <slot />
  </div>
</template>
