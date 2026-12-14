<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId, watchPostEffect } from 'vue'
import { activeIndex, navigate } from './roving'
import type { Tab } from './types'
const props = defineProps<{ label: string; items: Tab[] }>()
defineSlots<{ panel?(props: { item: Tab }): unknown }>()
const value = defineModel<string>({ required: true })
const active = computed(() => activeIndex(props.items, value.value))
const uid = useId()
const list = ref<HTMLElement>()
const underline = ref('none')
let resize: ResizeObserver | undefined

function measure() {
  const button = list.value?.querySelectorAll('button')[active.value]
  underline.value = button ? 'translateX(' + button.offsetLeft + 'px) scaleX(' + button.offsetWidth + ')' : 'scaleX(0)'
}
function choose(i: number) {
  value.value = props.items[i]!.value
  list.value?.querySelectorAll('button')[i]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') resize = new ResizeObserver(measure)
  if (list.value) resize?.observe(list.value)
  measure()
})
watchPostEffect(() => {
  const buttons = list.value?.querySelectorAll('button')
  if (buttons && props.items.length) buttons.forEach(button => resize?.observe(button))
  measure()
})
onUnmounted(() => resize?.disconnect())
</script>

<template>
  <div class="uic uic-tabs">
    <div ref="list" role="tablist" :aria-label="label" @keydown="navigate($event, items, active, choose)">
      <button v-for="(item, i) in items" :key="item.value" :id="uid + '-t' + i"
        type="button" role="tab" :aria-selected="active === i" :aria-controls="uid + '-p' + i"
        :disabled="item.disabled" :tabindex="active === i ? 0 : -1" @click="choose(i)">{{ item.label }}</button>
      <span class="uic-indicator" :style="{transform: underline}" aria-hidden="true"></span>
    </div>
    <div v-for="(item, i) in items" :key="item.value" :id="uid + '-p' + i" role="tabpanel"
      :aria-labelledby="uid + '-t' + i" :hidden="active !== i" tabindex="0">
      <slot name="panel" :item="item">{{ item.content }}</slot>
    </div>
  </div>
</template>
