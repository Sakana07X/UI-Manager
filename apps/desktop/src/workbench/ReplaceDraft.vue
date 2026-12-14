<script setup lang="ts">
import { onDeactivated, ref, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { t } from '../preferences'
import { project as workspace } from '../host'
import type { DocumentState } from './model'

const props=defineProps<{project?:DocumentState;busy:boolean}>()
const emit=defineEmits<{replace:[]}>()
const replaceDraftDialog = ref<HTMLDialogElement>()
function confirmReplacement() {
  if (!replaceDraftDialog.value?.open || props.busy || !props.project?.saved) return
  replaceDraftDialog.value.close()
  emit('replace')
}
watch([()=>props.project,()=>props.busy,()=>workspace.value?.id,()=>workspace.value?.revision],()=>{
  replaceDraftDialog.value?.close()
},{flush:'sync'})
onDeactivated(()=>replaceDraftDialog.value?.close())
defineExpose({showModal:()=>replaceDraftDialog.value?.showModal()})
</script>

<template>
  <dialog v-if="project?.saved" ref="replaceDraftDialog" class="studio-dialog replace-draft" data-replace-draft
    aria-labelledby="replace-title" aria-describedby="replace-message">
    <h2 id="replace-title">{{t('用本地草稿替换当前编辑？','Load the saved draft instead?')}}</h2>
    <p id="replace-message">{{t('载入后，未保存的布局改动和设计选择将丢失。项目文件不会改变。','Loading the saved draft will discard unsaved layout edits and design choices. Project files will not change.')}}</p>
    <div class="studio-line">
      <button autofocus type="button" @click="replaceDraftDialog?.close()">{{t('继续编辑','Keep editing')}}</button>
      <UiButton :disabled="busy" @click="confirmReplacement">{{t('载入并替换','Replace with saved draft')}}</UiButton>
    </div>
  </dialog>
</template>

<style scoped>
.replace-draft {inline-size:min(27rem,90vw); padding:1.25rem}
.replace-draft > .studio-line {padding:0; margin-block-start:1rem}
.replace-draft p {line-height:1.55; margin:.75rem 0}
</style>
