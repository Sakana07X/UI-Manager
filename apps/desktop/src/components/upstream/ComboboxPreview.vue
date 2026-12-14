<!-- Adapted from Reka UI 2.12.0: demo/Combobox/css (MIT, © 2023 UnoVue). -->
<script setup lang="ts">
import { computed, useId } from 'vue'
import {
  ComboboxRoot, ComboboxAnchor, ComboboxInput, ComboboxTrigger,
  ComboboxPortal, ComboboxContent, ComboboxViewport, ComboboxGroup, ComboboxLabel,
  ComboboxItem, ComboboxItemIndicator, ComboboxEmpty,
} from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const id = useId()
const groups = computed(() => props.english
  ? [{ name:'Fruit', items:['Apple','Banana','Orange'] }, { name:'Vegetables', items:['Cabbage','Carrots','Spinach'] }]
  : [{ name:'水果', items:['苹果','香蕉','橙子'] }, { name:'蔬菜', items:['卷心菜','胡萝卜','菠菜'] }])
</script>

<template>
  <div class="produce">
    <label :for="id">{{ english ? 'Fruit or vegetable' : '选择果蔬' }}</label>
    <ComboboxRoot class="picker" open-on-click>
      <ComboboxAnchor class="anchor">
        <ComboboxInput :id="id" class="query" autocomplete="off"
          :placeholder="english ? 'Try Apple' : '输入「苹果」试试'" />
        <ComboboxTrigger class="toggle">{{ english ? 'List' : '列表' }}</ComboboxTrigger>
      </ComboboxAnchor>
      <ComboboxPortal>
        <ComboboxContent position="popper" :side-offset="6" :collision-padding="12" class="reka-produce-dropdown">
          <ComboboxViewport class="reka-produce-viewport">
            <ComboboxEmpty class="empty">{{ english ? 'No matches' : '没有匹配项' }}</ComboboxEmpty>
            <ComboboxGroup v-for="group in groups" :key="group.name">
              <ComboboxLabel class="caption">{{ group.name }}</ComboboxLabel>
              <ComboboxItem v-for="item in group.items" :key="item" :value="item" class="choice">
                {{ item }}
                <ComboboxItemIndicator class="chosen">{{ english ? 'Selected' : '已选' }}</ComboboxItemIndicator>
              </ComboboxItem>
            </ComboboxGroup>
          </ComboboxViewport>
        </ComboboxContent>
      </ComboboxPortal>
    </ComboboxRoot>
  </div>
</template>

<style scoped>
.produce { inline-size:min(100%,21rem); color:var(--ui-text-primary,CanvasText) }
label { font-weight:600; display:block; margin-bottom:.5rem }
.picker { position:relative }
.anchor { display:flex; align-items:center; border:1px solid var(--ui-border-default,ButtonBorder); border-radius:.6rem; background:var(--ui-bg-surface,Canvas); padding-inline:.8rem .3rem }
.anchor:focus-within { outline:2px solid var(--ui-brand,Highlight); outline-offset:2px }
.query { flex:1; min-inline-size:0; font:inherit; color:inherit; background:none; border:none; outline:none; padding:.75rem 0 }
.toggle { padding:.5rem .65rem; border:none; background:none; cursor:pointer; font:inherit; color:var(--ui-brand,LinkText); font-weight:600 }
:global(.reka-produce-dropdown) { box-sizing:border-box; z-index:12; width:var(--reka-combobox-trigger-width); max-width:calc(100vw - 1.5rem); color:var(--ui-text-primary,CanvasText); background:var(--ui-bg-elevated,Canvas); border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.65rem; box-shadow:0 .45rem 1.4rem color-mix(in srgb,light-dark(var(--ui-text-primary,CanvasText),var(--ui-text-inverse,Canvas)) 12%,transparent) }
:global(.reka-produce-viewport) { max-height:min(23rem,50dvh,calc(var(--reka-combobox-content-available-height) - 1rem)); overflow-y:auto; padding:.35rem; overscroll-behavior:contain }
.choice { display:flex; align-items:center; justify-content:space-between; padding:.55rem .7rem; border-radius:.4rem; cursor:pointer; font-size:.95rem }
.choice[data-highlighted] { color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight) }
.caption,.empty { font-size:.8rem; color:var(--ui-text-secondary,CanvasText); padding:.5rem .7rem }
.chosen { font-size:.75rem }
@media (forced-colors:active) { .choice[data-highlighted] { outline:2px solid Highlight; outline-offset:-2px } }
</style>
