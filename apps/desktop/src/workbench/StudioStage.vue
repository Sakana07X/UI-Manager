<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { project as workspace, selectedPage, writing } from '../host'
import { t } from '../preferences'
import { useSharedPreview } from '../review/useSharedPreview'
import ProjectPreview from '../components/ProjectPreview.vue'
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
const {link,viewport,warning}=useSharedPreview()
const liveTools=ref<HTMLDetailsElement>()
function expand(panel?:HTMLDetailsElement){
  if(panel)panel.open=true
}
watch(()=>link.value ? liveTools.value : undefined,expand)
watch(()=>warning.value ? liveTools.value : undefined,expand)
const eligible=computed(()=>!planning.value && !props.project.readOnly && !workspace.value?.readOnly &&
  selectedPage.value?.id===props.page.id && !selectedPage.value.imported)
const targets=computed(()=>slots(props.page).map(block=>block.id))
</script>

<template>
  <details v-if="eligible" ref="liveTools" class="live-tools">
    <summary>{{t('本机实景联动','Live preview')}}</summary>
    <ProjectPreview compact :viewport="viewport" :slots="targets" :editing="writing" @select="editor?.reveal($event)"/>
  </details>
  <Rehearsal :page="page" :draft="draft" :project="project" :colors="colors" :canvas-theme="canvasTheme"
    :planning="planning" :imported="!!singleImport" :view="project.slotSummaries?.[page.id]?.view || singleImport?.view"
    :active="active" @edit="editor?.reveal($event)" @navigate="emit('navigate',$event)" />
  <LayoutEditor ref="editor" v-model:active="active" :project="project" :draft="draft" :page="page"
    :planning="planning" :single-import="!!singleImport" @status="emit('status',$event)"/>
</template>

<style scoped>
.live-tools {padding:.25rem .875rem;margin-block-end:.75rem;background:var(--paper);
  border:1px solid var(--rule);border-radius:var(--panel-radius)}
summary {padding-block:.5rem;font-weight:600;color:var(--ui-brand)}
.live-tools[open] {padding-block-end:.875rem}
</style>
