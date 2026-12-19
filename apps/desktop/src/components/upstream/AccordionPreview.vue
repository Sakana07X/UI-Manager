<!-- Adapted from Reka UI 2.12.0: demo/Accordion/css (MIT, © 2023 UnoVue). -->
<script setup lang="ts">
import { computed } from 'vue'
import { AccordionRoot, AccordionItem, AccordionHeader, AccordionTrigger, AccordionContent } from 'reka-ui'

const props = defineProps<{ english?: boolean; disabled?: boolean }>()
const questions = computed(() => props.english
  ? [
      ['Is it accessible?', 'The accordion follows the WAI-ARIA pattern and supports keyboard navigation.'],
      ['Does it include styles?', 'No. The host provides the typography, color and spacing.'],
      ['Can it animate?', 'Yes. The content height can be used for opening and closing transitions.'],
    ]
  : [
      ['支持键盘操作吗？', '支持。按方向键切换标题，按回车键或空格键展开和收起内容。'],
      ['组件自带样式吗？', '不自带。字号、颜色和间距由使用组件的应用提供。'],
      ['展开时可以加动效吗？', '可以。利用内容高度实现展开和收起，开启减少动态效果后直接切换。'],
    ])
</script>

<template>
  <AccordionRoot type="single" collapsible default-value="item-1" class="questions" :class="{ static:disabled }">
    <AccordionItem v-for="([label, text], i) in questions" :key="i" :value="'item-' + (i+1)" class="item">
      <AccordionHeader class="heading">
        <AccordionTrigger class="trigger">
          {{ label }}
          <span aria-hidden="true">{{ english ? 'Show' : '展开' }}</span>
          <span aria-hidden="true">{{ english ? 'Hide' : '收起' }}</span>
        </AccordionTrigger>
      </AccordionHeader>
      <AccordionContent class="answer"><div>{{ text }}</div></AccordionContent>
    </AccordionItem>
  </AccordionRoot>
</template>

<style scoped>
.questions { inline-size:min(100%,29rem); color:var(--ui-text-primary,CanvasText); background:var(--ui-bg-surface,Canvas); border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.75rem }
.item + .item { border-block-start:1px solid var(--ui-border-subtle,ButtonBorder) }
.heading { margin:0; font-size:.95rem }
.trigger { display:flex; align-items:center; justify-content:space-between; inline-size:100%; gap:1rem; padding:.9rem 1rem; background:none; border:none; font:inherit; font-weight:600; text-align:start; cursor:pointer; color:inherit }
.trigger:focus-visible { outline-offset:-3px }
.trigger span { flex:none; font-size:.78rem; color:var(--ui-brand,LinkText) }
.trigger[data-state=open] span:first-child,.trigger[data-state=closed] span:last-child { display:none }
.answer { overflow:hidden }
.answer div { padding:0 1rem 1rem; line-height:1.65; color:var(--ui-text-secondary,CanvasText) }
@media (prefers-reduced-motion:no-preference) {
  .questions:not(.static) .answer[data-state=open] { animation:expand .3s cubic-bezier(.87,0,.13,1) }
  .questions:not(.static) .answer[data-state=closed] { animation:expand .3s cubic-bezier(.87,0,.13,1) reverse }
}
@keyframes expand { from { height:0 } to { height:var(--reka-accordion-content-height) } }
</style>
