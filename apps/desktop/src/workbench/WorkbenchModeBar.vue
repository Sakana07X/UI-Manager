<script setup lang="ts">
import {computed} from 'vue'
import {UiBadge} from '@ui-manager/components'
import {context, pageId} from '../host'
import {t} from '../preferences'
import {useSharedPreview} from '../review/useSharedPreview'
import ToolIcon from '../components/ToolIcon.vue'

const props=defineProps<{openNotes?:number}>()
const count=computed(()=>props.openNotes ?? (context.value?.page===pageId.value ? context.value.notes : 0))
const {link}=useSharedPreview()
</script>

<template>
  <header class="modes">
    <h1>{{t('页面工作台','Page studio')}}</h1>
    <nav :aria-label="t('工作台模式','Studio mode')">
      <RouterLink to="/studio" data-workbench-mode="edit">
        <ToolIcon name="studio"/>{{t('编排态','Edit')}}
      </RouterLink>
      <RouterLink to="/review" data-workbench-mode="review"
        :aria-label="count ? t('批注态，'+count+' 条待处理批注','Review, '+count+(count===1?' open note':' open notes')) : undefined">
        <ToolIcon name="review"/>{{t('批注态','Review')}}
        <span v-if="count" aria-hidden="true">{{count}}</span>
      </RouterLink>
    </nav>
    <UiBadge v-if="link" tone="success" data-workbench-live>{{t('实景已连','Live preview')}} · 127.0.0.1:{{link.port}}</UiBadge>
  </header>
</template>

<style scoped>
.modes,nav,a {display:flex;align-items:center}
.modes {flex-wrap:wrap;gap:.5rem 1rem;margin-block-end:.875rem}
.modes h1 {margin:0}
nav {padding:.2rem;background:var(--wash);border:1px solid var(--rule);border-radius:var(--panel-radius)}
a {min-block-size:2.25rem;gap:.375rem;padding:.25rem .75rem;font-size:.875rem;font-weight:600;
  text-decoration:none;color:var(--ui-text-secondary);border-radius:var(--ui-control-radius)}
a[aria-current] {background:var(--ui-brand);color:var(--ui-text-inverse)}
a:not([aria-current]):is(:hover,:focus-visible) {color:var(--ui-brand)}
nav span {font-variant-numeric:tabular-nums;border:1px solid;border-radius:1rem;padding-inline:.35rem;font-size:var(--ui-caption)}
[data-workbench-live] {margin-inline-start:auto}
@media (max-width:32rem) {
  .modes {justify-content:space-between;gap:.5rem}
  nav {order:1;flex:1 0 100%}
  a {flex:1;justify-content:center;min-block-size:2.75rem}
}
@media (forced-colors:active) { a[aria-current] {outline:2px solid Highlight;outline-offset:-2px} }
</style>
