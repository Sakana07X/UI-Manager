<script setup lang="ts">
import { computed, ref } from 'vue'
import { project as workspace } from '../host'
import { slots, type DocumentState, type Draft, type Page } from './model'
import Rehearsal from './Rehearsal.vue'
import LayoutEditor from './LayoutEditor.vue'

const props=defineProps<{project:DocumentState; draft:Draft; page:Page; colors:Record<string,string>; canvasTheme:'light'|'dark'}>()
const emit=defineEmits<{status:[value:string]; navigate:[id:string]}>()
const selection=ref<{page:Page;id:string}>()
const active=computed({
  get:()=>selection.value?.page===props.page ? selection.value.id : '',
  set:(id:string)=>{selection.value={page:props.page,id}},
})
const planning=computed(()=>!props.project.draft.pages.some(item=>item.id===props.page.id))
const singleImport=computed(()=>!planning.value && slots(props.page).length===1
  ? workspace.value?.pages.find(p=>p.id===props.page.id && p.imported) : undefined)
const editor=ref<InstanceType<typeof LayoutEditor>>()
</script>

<template>
  <Rehearsal :page="page" :draft="draft" :project="project" :colors="colors" :canvas-theme="canvasTheme"
    :planning="planning" :imported="!!singleImport" :view="project.slotSummaries?.[page.id]?.view || singleImport?.view"
    :active="active" @edit="editor?.reveal($event)" @navigate="emit('navigate',$event)" />
  <LayoutEditor ref="editor" v-model:active="active" :project="project" :draft="draft" :page="page"
    :planning="planning" :single-import="!!singleImport" @status="emit('status',$event)"/>
</template>
