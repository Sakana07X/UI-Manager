<script setup lang="ts">
import {computed,onMounted,onScopeDispose,ref,watch,onActivated,onDeactivated} from 'vue'
import {UiCard} from '@ui-manager/components'
import {checkKeys} from '../expert'
import {bound,diagnostics,project} from '../host'
import CheckList from './diagnostics/CheckList.vue'
import HealthSummary from './diagnostics/HealthSummary.vue'
import InitialLayouts from './diagnostics/InitialLayouts.vue'

type Report=Omit<NonNullable<typeof diagnostics.value>,'checkedAt'> & {kind:string}
const results=computed(() => diagnostics.value?.checks ?? {})
const list=ref<InstanceType<typeof CheckList>>()
const initial=ref<InstanceType<typeof InitialLayouts>>()
const busy = ref(false)
const failed = ref(false)
const expanded = ref(false)
const completed=computed(()=>diagnostics.value?.checkedAt ?? '')
const missing=computed(()=>results.value.layout===false && diagnostics.value?.layoutDetail?.reason==='manifest-missing')
const passed=computed(()=>checkKeys.filter(key=>results.value[key]===true).length)
let request=0
let disposed=false
let active=true
onDeactivated(()=>{ active=false; request++ })
onActivated(()=>{
  if(active)return
  active=true
  if(diagnostics.value)failed.value=false
  else void inspect()
})
onScopeDispose(()=>{disposed=true})

function toggle(){
  list.value?.dismiss()
  expanded.value=!expanded.value
}
async function inspect(afterWrite=false) {
  if(!active || disposed || busy.value || initial.value?.action || !project.value?.ready || project.value.readOnly)return
  const {id,revision}=project.value
  const run=++request
  const current=()=>!disposed && run===request && project.value?.id===id && project.value.revision===revision
  initial.value?.reset(afterWrite)
  list.value?.dismiss()
  busy.value = true
  failed.value = false
  try {
    diagnostics.value = undefined
    const report = await bound<Report>('workspace_doctor')
    if(!current())return
    if (report.kind !== 'doctor' || !report.checks) throw new Error()
    diagnostics.value = {...report,checkedAt:new Date().toLocaleTimeString('zh-CN', {hour12:false})}
    if (passed.value<checkKeys.length) expanded.value = true
  } catch {
    if(current())failed.value = true
  } finally {
    busy.value = false
    // A change the watcher hasn't processed yet will start its own check.
    if(!disposed && run!==request)void inspect()
  }
}
onMounted(()=>{ if(!diagnostics.value)void inspect() })
watch([()=>project.value?.id,()=>project.value?.revision],()=>{
  if (initial.value?.action==='confirm')return // Recheck once when the native call finishes, even if revision is unchanged.
  initial.value?.discardPreview()
  if(busy.value)request++ // Invalidate even if the project switches back before the reply.
  else void inspect()
})
</script>

<template>
  <UiCard class="panel report" aria-labelledby="diagnostics-title" @mouseleave="list?.leave()" @focusout="list?.blur($event)">
    <HealthSummary :passed="passed" :completed="completed" :expanded="expanded" :busy="busy" :failed="failed"
      :disabled="!!initial?.action" @toggle="toggle" @inspect="inspect()" />
    <CheckList ref="list" :results="results" :expanded="expanded" :busy="busy" :completed="completed" :missing="missing" />
    <InitialLayouts ref="initial" :missing="missing" :busy="busy" :results="results" :inspect="inspect" @dismiss="list?.dismiss()" />
  </UiCard>
</template>
