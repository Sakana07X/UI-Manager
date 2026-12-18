<script setup lang="ts">
import {computed, provide, ref, shallowRef, watch} from 'vue'
import ReviewLayout from '../ui-gen/review.layout.vue'
import {lang} from '../preferences'
import {pageId, project, selectedPage} from '../host'
import WorkbenchModeBar from '../workbench/WorkbenchModeBar.vue'
import PageOutline from '../workbench/PageOutline.vue'
import StudioStage from '../workbench/StudioStage.vue'
import {studioLanguage} from '../workbench/language'
import {studio} from '../workbench/bridge'
import {blockTitle, slots, type DocumentState, type Page, type Row} from '../workbench/model'
import ReviewTimeline from '../review/ReviewTimeline.vue'
import {useReviewNotes} from '../review/useReviewNotes'
import '../workbench/main.css'

provide(studioLanguage,lang)
const stage=ref<InstanceType<typeof StudioStage>>()
const timeline = ref<InstanceType<typeof ReviewTimeline>>()
const notes = useReviewNotes()
const openNotes = computed(() => {
  const {queue} = notes
  if (queue.busy || queue.cursor || queue.disconnected) return
  return queue.items.filter(item => item.pageId === pageId.value && item.status === 'open').length
})
const doc=shallowRef<DocumentState>()
watch([()=>project.value?.revision,()=>project.value?.readOnly,()=>project.value?.ready],async (_,__,cleanup)=>{
  doc.value=undefined
  if(!project.value?.ready || project.value.readOnly)return
  let current=true
  cleanup(()=>{current=false})
  try {
    const result=await studio('studio read',{}) as DocumentState
    if(current && Array.isArray(result.draft.pages))doc.value=result
  } catch {
    // A missing layout must not prevent reviewing targets returned by the host.
  }
},{immediate:true})
const page=computed<Page|undefined>(()=>{
  const entry=selectedPage.value
  if(!entry)return
  const saved=doc.value?.draft.pages.find(p=>p.id===entry.id)
  const rows=Object.values(saved?.regions ?? {}).flat()
  const main=notes.targets.rows.flatMap(ids=>matchRow(rows,ids))
  return {id:entry.id,title:entry.title,regions:{main},overlays:notes.targets.overlays.map(id=>({id}))}
})
const titles=computed(()=>{
  const saved=doc.value?.draft.pages.find(item=>item.id===pageId.value)
  const summaries=doc.value?.slotSummaries?.[pageId.value]?.slots
  const blocks=saved ? [...slots(saved),...saved.overlays] : []
  return new Map(blocks.map(block=>[block.id,blockTitle(block,summaries?.[block.id])]))
})
function matchRow(rows:Row[],ids:string[]) {
  const row=rows.find(r=>r.blocks.length===ids.length && r.blocks.every((b,i)=>b.id===ids[i]))
  return row ?? ids.map(id=>({grid:'12',blocks:[{id,span:12}]}))
}
function annotate(id:string) {
  if(notes.queue.busy)return
  notes.selectSlot(id)
  timeline.value?.focusNote()
}
</script>

<template>
  <section class="studio">
    <div class="studio-top"><WorkbenchModeBar :truncated="!!notes.queue.cursor" :open-notes="openNotes"/></div>
    <div class="work-area" v-if="project && page">
      <ReviewLayout>
        <template #tree>
          <PageOutline v-model:current="pageId" :pages="project.pages" :page="page" :project="doc"
            :active="notes.targets.target" :notes="notes" :counts="notes.counts" @select="stage?.select($event)"/>
        </template>
        <template #stage>
          <StudioStage ref="stage" :project="doc" :draft="doc?.draft" :page="page" :notes="notes"
            @navigate="pageId=$event" @annotate="annotate"/>
        </template>
        <template #properties>
          <ReviewTimeline ref="timeline" :titles="titles" :notes="notes"/>
        </template>
      </ReviewLayout>
    </div>
  </section>
</template>
