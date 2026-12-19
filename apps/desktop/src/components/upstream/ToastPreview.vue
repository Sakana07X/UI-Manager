<script setup lang="ts">
import { ref } from 'vue'
import { ToastProvider, ToastRoot, ToastTitle, ToastDescription, ToastClose, ToastViewport } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const open = ref(false)
const trigger = ref<HTMLButtonElement>()
</script>

<template>
  <ToastProvider :duration="8000">
    <button ref="trigger" class="action" type="button" @click="open=true">{{ t('保存设置','Save settings') }}</button>
    <ToastRoot v-model:open="open" class="reka-toast-preview">
      <div>
        <ToastTitle><strong>{{ t('设置已保存','Settings saved') }}</strong></ToastTitle>
        <ToastDescription>{{ t('仅在当前预览中生效。','Only applied in this preview.') }}</ToastDescription>
      </div>
      <ToastClose class="action close">{{ t('关闭','Close') }}</ToastClose>
    </ToastRoot>
    <ToastViewport class="reka-toast-viewport" @keydown.esc.stop="open=false; trigger?.focus()" :label="t('通知 (F8)','Notifications (F8)')" />
  </ToastProvider>
</template>

<style scoped>
.action { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; padding:.65rem 1rem; border:0; border-radius:var(--ui-control-radius,.55rem); color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight); font:inherit; font-weight:600; cursor:pointer }
.action:hover,.action:focus-visible,.action:active { background:var(--ui-brand-hover,Highlight) }
:global(.reka-toast-preview) { box-sizing:border-box; z-index:25; max-inline-size:calc(100vw - 2rem); padding:1rem; border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem; background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); box-shadow:var(--shadow-float,0 8px 24px color-mix(in srgb,CanvasText 12%,transparent)); line-height:1.5 }
:global(.reka-toast-viewport) { position:fixed; inset:auto 1rem 1rem auto; z-index:24; margin:0; padding:0; list-style:none; max-width:calc(100vw - 2rem) }
:global(.reka-toast-preview) { display:flex; align-items:center; gap:1rem; border-inline-start:4px solid var(--ui-brand,Highlight); font-size:.9rem }
.close { flex:none }
</style>
