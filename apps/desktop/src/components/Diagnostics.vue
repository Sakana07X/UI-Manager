<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue'
import {UiCard} from '@ui-manager/components'
import {checkKeys} from '../expert'
import {bound,diagnostics,project} from '../host'
import CheckList from './diagnostics/CheckList.vue'
import HealthSummary from './diagnostics/HealthSummary.vue'
import InitialLayouts from './diagnostics/InitialLayouts.vue'

type Report=NonNullable<typeof diagnostics.value> & {kind:string}
const results=ref<Report['checks']>({})
const list=ref<InstanceType<typeof CheckList>>()
const initial=ref<InstanceType<typeof InitialLayouts>>()
const busy = ref(false)
const failed = ref(false)
const expanded = ref(false)
const completed = ref('')
const missing=computed(()=>results.value.layout===false && diagnostics.value?.layoutDetail?.reason==='manifest-missing')
const passed=computed(()=>checkKeys.filter(key=>results.value[key]===true).length)

function toggle(){
  list.value?.dismiss()
  expanded.value=!expanded.value
}
async function inspect(afterWrite=false) {
  if(busy.value || initial.value?.action)return
  initial.value?.reset(afterWrite)
  list.value?.dismiss()
  busy.value = true
  failed.value = false
  completed.value = ''
  results.value = {}
  try {
    diagnostics.value = undefined
    const report = await bound<Report>('workspace_doctor')
    if (report.kind !== 'doctor' || !report.checks) throw new Error()
    results.value = report.checks
    diagnostics.value = report
    if (passed.value<checkKeys.length) expanded.value = true
    completed.value = new Date().toLocaleTimeString('zh-CN', {hour12:false})
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
onMounted(()=>inspect())
watch(() => project.value?.revision,()=>{
  if (initial.value?.action==='confirm')return // Recheck once when the native call finishes, even if revision is unchanged.
  initial.value?.discardPreview()
  void inspect()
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
