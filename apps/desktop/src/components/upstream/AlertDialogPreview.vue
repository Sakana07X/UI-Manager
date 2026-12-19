<script setup lang="ts">
import { ref } from 'vue'
import { AlertDialogRoot, AlertDialogTrigger, AlertDialogPortal, AlertDialogOverlay, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel, AlertDialogAction } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const draft = ref(true)
const restore = ref<HTMLButtonElement>()
const trigger = ref<{ $el:HTMLButtonElement }>()
</script>

<template>
  <AlertDialogRoot>
    <div class="stack">
      <strong role="status">{{ draft ? t('有未保存的草稿','Unsaved draft') : t('草稿已清除','Draft cleared') }}</strong>
      <AlertDialogTrigger v-if="draft" ref="trigger" class="action">{{ t('放弃草稿','Discard draft') }}</AlertDialogTrigger>
      <button v-else ref="restore" class="action" type="button" @click="draft=true; $nextTick(()=>trigger?.$el.focus())">{{ t('恢复草稿','Restore draft') }}</button>
    </div>
    <AlertDialogPortal>
      <AlertDialogOverlay class="veil" />
      <AlertDialogContent class="panel" @close-auto-focus="restore?.focus()">
        <AlertDialogTitle>{{ t('放弃当前草稿？','Discard this draft?') }}</AlertDialogTitle>
        <AlertDialogDescription>{{ t('只会清除示例中的未保存内容。','Only unsaved changes in this preview will be cleared.') }}</AlertDialogDescription>
        <footer>
          <AlertDialogCancel class="cancel">{{ t('取消','Cancel') }}</AlertDialogCancel>
          <AlertDialogAction class="action" @click="draft=false">{{ t('确认放弃','Discard') }}</AlertDialogAction>
        </footer>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

<style scoped>
.action { display:inline-flex; align-items:center; justify-content:center; gap:.65rem; padding:.65rem 1rem; border:0; border-radius:var(--ui-control-radius,.55rem); color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight); font:inherit; font-weight:600; cursor:pointer }
.action:hover,.action:focus-visible,.action:active { background:var(--ui-brand-hover,Highlight) }
.stack { display:grid; justify-items:center; gap:.85rem; width:min(100%,20rem) }
.panel { box-sizing:border-box; z-index:25; max-inline-size:calc(100vw - 2rem); padding:1rem; border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem; background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); box-shadow:var(--shadow-float,0 8px 24px color-mix(in srgb,CanvasText 12%,transparent)); line-height:1.5 }
.veil { position:fixed; inset:0; z-index:24; background:color-mix(in srgb,light-dark(var(--ui-text-primary,CanvasText),var(--ui-text-inverse,Canvas)) 46%,transparent) }
.panel { position:fixed; inset:0; margin:auto; width:24rem; height:fit-content; max-height:90dvh; overflow:auto; padding:1.5rem }
h2 { font-size:1.15rem }
p { margin:.6rem 0 1.5rem; color:var(--ui-text-secondary,CanvasText) }
footer { display:flex; justify-content:end; gap:.65rem }
.cancel { background:var(--ui-bg-subtle,ButtonFace); color:inherit; padding:.65rem 1rem; border:0; border-radius:.5rem; cursor:pointer }
</style>
