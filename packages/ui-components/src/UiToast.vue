<script setup lang="ts">
import { nextTick, ref, watchPostEffect } from 'vue'
import type { Toast } from './types'
withDefaults(defineProps<{ label?: string; dismissPrefix?: string }>(), { label: '通知', dismissPrefix: '关闭：' })
const items = defineModel<Toast[]>('items', { required: true })
const emit = defineEmits<{ dismiss: [id: string] }>()
const host = ref<HTMLElement>()
let previous = new Set<string>()
let origin: HTMLElement | null = null
const message = ref('')

watchPostEffect(() => {
  const node = host.value
  if (!node) return
  const fresh = items.value.filter(item => !previous.has(item.id))
  if (!previous.size && items.value.length && document.activeElement instanceof HTMLElement) {
    origin = document.activeElement
  }
  previous = new Set(items.value.map(item => item.id))
  if (typeof node.showPopover === 'function' && node.isConnected) {
    if (items.value.length && !node.matches(':popover-open')) node.showPopover()
    if (!items.value.length && node.matches(':popover-open')) node.hidePopover()
  }
  const text = fresh.map(item => item.message).join(' · ')
  const doc = document as Document & { ariaNotify?: (text: string) => void }
  if (text && doc.ariaNotify) doc.ariaNotify(text)
  else message.value = text
})

// Remove the dismissed button synchronously before focusing the next live item.
function remove(_el: Element, done: () => void) { done() }

async function dismiss(id: string, i: number) {
  items.value = items.value.filter(item => item.id !== id)
  emit('dismiss', id)
  await nextTick()
  const buttons = host.value?.querySelectorAll('button')
  const next = buttons?.item(i) || buttons?.item(i - 1)
  if (next) next.focus()
  else if (origin?.isConnected) origin.focus()
}
</script>

<template>
  <div class="uic">
    <span role="status" class="uic-sr">{{ message }}</span>
    <ol ref="host" class="uic-toast" popover="manual" :aria-label="label">
      <TransitionGroup name="uic-stack" @leave="remove">
        <li v-for="(item, i) in items" :key="item.id">
          <span>{{ item.message }}</span>
          <button type="button" :aria-label="dismissPrefix + item.message" @click="dismiss(item.id, i)">×</button>
        </li>
      </TransitionGroup>
    </ol>
  </div>
</template>
