<script setup lang="ts">
import type { DocumentState, Draft, Page } from './model'
import Rehearsal from './Rehearsal.vue'
import LayoutEditor from './LayoutEditor.vue'

defineProps<{project:DocumentState; draft:Draft; page:Page; colors:Record<string,string>; canvasTheme:'light'|'dark'}>()
const emit=defineEmits<{status:[value:string]}>()
</script>

<template>
  <Rehearsal :key="page.id" :page="page" :draft="draft" :library="project.library" :colors="colors" :canvas-theme="canvasTheme" />
  <LayoutEditor :project="project" :draft="draft" :page="page" @status="emit('status',$event)"/>
</template>
