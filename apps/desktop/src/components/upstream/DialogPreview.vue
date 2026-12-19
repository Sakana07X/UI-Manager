<!-- Adapted from Reka UI 2.12.0: demo/Dialog/css (MIT, © 2023 UnoVue). -->
<script setup lang="ts">
import { ref, useId } from 'vue'
import {
  DialogRoot, DialogTrigger, DialogPortal, DialogOverlay,
  DialogContent, DialogTitle, DialogDescription, DialogClose,
} from 'reka-ui'

defineProps<{ english?: boolean; disabled?: boolean }>()
const id = useId()
const name = ref('Pedro Duarte')
const draft = ref('')
function save() {
  if (draft.value.trim()) name.value = draft.value.trim()
}
</script>

<template>
  <DialogRoot @update:open="open => { if (open) draft = name }">
    <div class="identity">
      <strong>{{ name }}</strong>
      <DialogTrigger class="action">{{ english ? 'Edit profile' : '编辑个人资料' }}</DialogTrigger>
    </div>
    <DialogPortal>
      <DialogOverlay class="veil" :class="{ static:disabled }" />
      <DialogContent class="profile" :class="{ static:disabled }" :aria-label="english ? 'Edit profile' : '编辑个人资料'">
        <DialogTitle class="title">{{ english ? 'Edit profile' : '编辑个人资料' }}</DialogTitle>
        <DialogDescription class="description">
          {{ english ? 'Changes stay in this preview only.' : '只在当前预览中生效，不会写入项目。' }}
        </DialogDescription>
        <label :for="id">{{ english ? 'Display name' : '显示名称' }}</label>
        <input :id="id" v-model="draft" maxlength="40" autocomplete="off" />
        <div class="actions">
          <DialogClose class="cancel">{{ english ? 'Cancel' : '取消' }}</DialogClose>
          <DialogClose class="action" :disabled="!draft.trim()" @click="save">
            {{ english ? 'Save changes' : '保存更改' }}
          </DialogClose>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.identity { display:grid; justify-items:center; gap:.9rem; overflow-wrap:anywhere }
.identity strong,.title { font-size:1.125rem; margin:0 }
.veil { position:fixed; inset:0; z-index:20; background:color-mix(in srgb,light-dark(var(--ui-text-primary,CanvasText),var(--ui-text-inverse,Canvas)) 46%,transparent) }
.profile {
  box-sizing:border-box; position:fixed; z-index:21; inset:0; margin:auto; height:fit-content;
  width:min(25rem,92vw); max-height:88dvh; overflow:auto; padding:1.5rem; border:1px solid var(--ui-border-subtle,ButtonBorder);
  background:var(--ui-bg-elevated,Canvas); color:var(--ui-text-primary,CanvasText); border-radius:.875rem;
  box-shadow:0 .75rem 3rem color-mix(in srgb,light-dark(var(--ui-text-primary,CanvasText),var(--ui-text-inverse,Canvas)) 16%,transparent)
}
.description { color:var(--ui-text-secondary,CanvasText); font-size:.875rem; margin:.4rem 0 1.25rem }
label { display:block; font-size:.875rem; font-weight:600 }
input { box-sizing:border-box; width:100%; margin-top:.4rem; border-radius:.5rem; padding:.65rem; background:var(--ui-bg-canvas,Canvas); border:1px solid var(--ui-border-default,ButtonBorder); font:inherit; color:inherit }
.actions { display:flex; flex-wrap:wrap; gap:.5rem; justify-content:flex-end; margin-top:1.25rem }
.action,.cancel { padding:.6rem 1rem; border-radius:.5rem; cursor:pointer; font:inherit; font-weight:600; border:1px solid transparent }
.action { color:var(--ui-text-inverse,HighlightText); background:var(--ui-brand,Highlight) }
.action:enabled:hover,.action:enabled:focus-visible,.action:enabled:active { background:var(--ui-brand-hover,Highlight) }
.action:disabled { opacity:.5; cursor:not-allowed }
.cancel { color:inherit; background:var(--ui-bg-subtle,ButtonFace) }
@media (prefers-reduced-motion:no-preference) {
  .veil:not(.static) { animation:reveal .15s cubic-bezier(.16,1,.3,1) }
  .profile:not(.static) { animation:present .15s cubic-bezier(.16,1,.3,1) }
  @keyframes reveal { from { opacity:0 } }
  @keyframes present { from { opacity:0; transform:translateY(2%) scale(.96) } }
}
@media (prefers-reduced-motion:reduce) {
  .veil { animation:none }
  .profile { animation:none; transform:none }
}
</style>
