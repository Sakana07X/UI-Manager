<script setup lang="ts">
import {computed,onDeactivated,onUnmounted,ref,watch} from 'vue'
import {UiButton} from '@ui-manager/components'
import {bound,choosing,project,recoveryNeeded,statusBusy,writing} from '../host'
import {t} from '../preferences'

const props=defineProps<{id:string;view:string;compact?:boolean;paused?:boolean}>()
type Reason='ok'|'import'|'usage'|'slots'|'layout-missing'|'layout-mismatch'|'syntax'|'unsupported'
const issues={
  'missing-end-tag':'syntax','invalid-template':'syntax','invalid-script':'syntax',
  'unsupported-block':'unsupported','dynamic-slot':'unsupported','analysis-incomplete':'unsupported',
  'wrong-import':'import','slot-mismatch':'slots',
} as const
type Issue=keyof typeof issues
type Report={
  pageId:string; view:string; layout:string; expectedImport:string; expectedSlots:string[]
  status:'bound'|'pending'; reason:Reason; importKind:'relative'|'nuxt-root'|null
  scope:'page'; runtimeVerified:false; issue?:Issue; line?:number; column?:number
}
const report=ref<Report>()
const failed=ref(false)
const parseError=ref(false)
const checking=ref(false)
const disabled=computed(()=>props.paused || !project.value?.ready || project.value.readOnly || !props.id || !props.view ||
  statusBusy.value || writing.value || choosing.value || recoveryNeeded.value)
const otherCount=computed(()=>project.value?.bindingStatus==='pending'
  ? project.value.bindingPending?.filter(path=>path!==props.view).length : undefined)
const messages=computed(()=>({
  ok:t('当前页源码绑定通过','Page source binding verified'),
  syntax:t('文件语法需要检查，尚未核实绑定。','Check the file syntax. Binding not verified.'),
  unsupported:t('需要人工核对，不能据此判定页面有错。','Manual review needed. This does not mean the page is broken.'),
  import:t('未识别到布局导入，请核对导入路径。','Layout import not recognized. Check the import path.'),
  usage:t('已找到布局导入，请核对模板是否使用该布局。','Import found. Check that the template uses the layout.'),
  slots:t('请核对模板中的命名插槽是否匹配。','Check the named slots in the template.'),
  'layout-missing':t('缺少本页布局文件，请先查看工作区诊断。','Page layout missing. Review Workspace checks first.'),
  'layout-mismatch':t('布局文件与预期不符，请先核对本地改动。','Layout differs from expectations. Review local changes first.'),
}))
const guidance=computed<Record<Issue,string>>(()=>({
  'missing-end-tag':t('缺少结束标签。请从起始标签检查嵌套和闭合顺序。','Missing end tag. Starting at the opening tag, check nesting and closing order.'),
  'invalid-template':t('请检查模板里的标签、属性和表达式是否完整。','Check the template for incomplete tags, attributes or expressions.'),
  'invalid-script':t('请检查脚本里的括号、引号和声明是否完整。','Check the script for unmatched brackets, quotes or incomplete declarations.'),
  'unsupported-block':t('页面可能使用外部文件、预处理器或非标准区块。请结合项目配置人工核对。','External files, preprocessors or nonstandard blocks may be involved. Check the project configuration manually.'),
  'dynamic-slot':t('插槽名动态生成，静态检查无法确认。请在可信预览中核对实际插槽名。','A dynamic slot name cannot be resolved statically. Check its rendered name in a trusted preview.'),
  'analysis-incomplete':t('静态分析未覆盖此写法。请人工核对布局导入和插槽使用，不要直接替换源码。','Static analysis was inconclusive. Inspect the layout import and slots manually before editing.'),
  'wrong-import':t('布局导入指向其他文件。请核对路径，不要手改生成文件。','The layout import targets a different file. Compare its path; do not edit the generated file.'),
  'slot-mismatch':t('布局组件上的插槽和预期不一致。请核对名称、大小写和重复项。','The layout slots differ from the expected set. Check names, casing and duplicates.'),
}))
const location=computed(()=>{
  const r=report.value
  if(!r?.issue||!Number.isSafeInteger(r.line)||!Number.isSafeInteger(r.column)||(r.line??0)<1||(r.column??0)<1)return
  return t('第 ','Line ')+r.line+t(' 行，第 ', ', column ')+r.column+t(' 列','')
})
let epoch=0
function reset(){
  epoch++
  checking.value=false
  report.value=undefined
  failed.value=false
  parseError.value=false
}
watch([project,()=>props.id,()=>props.view,choosing,writing,recoveryNeeded],reset,{flush:'sync'})
onDeactivated(reset)
onUnmounted(reset)
async function check(){
  if(disabled.value || checking.value)return
  reset()
  const run=epoch
  checking.value=true
  try {
    const data=await bound<Report>('project_review',{op:'binding status',payload:{pageId:props.id}})
    if(run!==epoch)return
    if(data?.scope!=='page'||data.runtimeVerified!==false||data.pageId!==props.id||data.view!==props.view||
      data.layout!=='src/ui-gen/'+props.id+'.layout.vue'||typeof data.expectedImport!=='string'||
      !Array.isArray(data.expectedSlots)||!data.expectedSlots.every(s=>typeof s==='string')||
      !Object.hasOwn(messages.value,data.reason)||
      (data.reason==='ok' ? data.status!=='bound'||!['relative','nuxt-root'].includes(data.importKind??'') : data.status!=='pending'))
      throw Error('Invalid page response')
    // Only the recognized category may supply a local hint. Never display compiler messages or source text.
    const issue=typeof data.issue==='string'&&Object.hasOwn(issues,data.issue)&&issues[data.issue]===data.reason?data.issue:undefined
    report.value={pageId:data.pageId,view:data.view,layout:data.layout,expectedImport:data.expectedImport,
      expectedSlots:data.expectedSlots,status:data.status,reason:data.reason,importKind:data.importKind,
      scope:data.scope,runtimeVerified:false,issue,line:data.line,column:data.column}
  } catch(cause) {
    if(run===epoch){failed.value=true;parseError.value=/PARSE|SYNTAX|TARGET_ERROR/.test(String(cause))}
  }
  finally {if(run===epoch)checking.value=false}
}
</script>

<template>
  <div class="source-status" :class="{compact}" data-page-binding>
    <UiButton :variant="compact?'quiet':'secondary'" :data-check-binding="compact?undefined:''"
      :data-batch-reason-check="compact?id:undefined" :aria-label="compact?t('只读核对此页：','Check this page (read-only): ')+view:undefined"
      :disabled="disabled" :aria-disabled="disabled || checking" :aria-busy="checking" @click="check">
      {{checking?t('核对中…','Checking…'):compact?t('只读核对此页','Check this page (read-only)'):t('核对当前页绑定','Check this page’s binding')}}
    </UiButton>
    <small v-if="!compact">{{t('只读核对已保存的源码，不写入构建记录。','Reads saved source only. Does not update build records.')}}</small>
    <div aria-live="polite">
      <p v-if="failed" data-binding-error>{{parseError?t('无法解析或核对页面与布局。请检查 Vue 语法，例如标签是否闭合。','Could not parse or check the page and layout. Check Vue syntax, including closing tags.'):t('无法核对本页。请确认文件可读，刷新项目信息后重试。','Could not check this page. Check file access, refresh the project and retry.')}}</p>
      <div v-else-if="report" :data-source-result="report.status">
        <strong>{{messages[report.reason]}}</strong>
        <template v-if="report.issue">
          <p v-if="location" data-binding-location><code>{{report.view}}</code> · <b>{{location}}</b></p>
          <p :data-binding-guidance="report.issue">{{guidance[report.issue]}}</p>
          <p v-if="report.issue==='wrong-import'"><code>{{report.expectedImport}}</code></p>
          <p v-if="report.issue==='slot-mismatch'">{{t('预期插槽','Expected slots')}} · <code>{{report.expectedSlots.join(', ') || '—'}}</code></p>
        </template>
        <p v-if="compact">{{t('只核对当前源码，不更改批量筛选结果。改动保存后请重新核对。','This checks saved source only. Recheck the batch after saving edits to update the list.')}}</p>
        <p v-if="!compact && project?.bindingStatus==='unverified'">{{t('暂无匹配的构建记录，不能据此推断其他页面的绑定状态。','No matching build record. This check says nothing about other pages.')}}</p>
        <p v-else-if="!compact&&otherCount">{{t('上次读取的构建记录中另有','Other pages pending in the last build record read:')}} {{otherCount}} {{t('页待核实。','')}}</p>
        <p v-if="report.status==='pending'">{{t('未验证运行效果，未写入文件。','Runtime not verified. No files written.')}}</p>
        <p v-else>{{t('未验证 Nuxt / Vue 运行效果。源码变更后，如需更新构建记录，请另行确认执行','Nuxt / Vue runtime not tested. If saved changes need a new build record, separately approve')}} <code>ui-manager build --json</code>{{t('，完成后刷新项目信息。',' and refresh project information afterward.')}}</p>
        <details>
          <summary>{{t('查看核对依据','Check details')}}</summary>
          <code>{{report.view}} → {{report.layout}}</code>
          <p>{{t('相对导入路径','Relative import path')}} · <code>{{report.expectedImport}}</code></p>
          <p v-if="report.importKind==='nuxt-root'">{{t('已识别 Nuxt 根别名','Recognized Nuxt root alias')}} · <code>~~/{{report.layout}}</code></p>
          <p>{{t('预期插槽','Expected slots')}} · <code>{{report.expectedSlots.join(', ') || '—'}}</code></p>
        </details>
      </div>
    </div>
  </div>
</template>

<style scoped>
.source-status {font-size:.8125rem;line-height:1.55;margin-block:.5rem;min-inline-size:0;overflow-wrap:anywhere}
.source-status:not(.compact) {display:flex;align-items:center;flex-wrap:wrap;column-gap:.625rem}
.source-status small {font-size:inherit;color:var(--ui-text-secondary);flex:1 1 18rem;margin-block-start:.5rem}
.source-status > [aria-live] {min-inline-size:0;flex-basis:100%}
.source-status button {max-inline-size:100%;white-space:normal}
.source-status [data-source-result] {margin-block-start:.5rem;padding:.625rem .875rem;border-radius:var(--ui-control-radius);background:var(--ui-bg-surface);border:1px solid var(--rule)}
.source-status p {margin-block:.25rem}
.source-status code {font:.8rem/1.5 var(--ui-mono);white-space:pre-wrap}
.source-status.compact {margin:0}
.source-status.compact button {min-block-size:2rem;margin:0}
[data-binding-location] {padding:.375rem .5rem;background:var(--ui-bg-subtle);color:var(--ui-text-primary);border-radius:.375rem}
[data-binding-location] b {white-space:nowrap}
.source-status summary {cursor:pointer;color:var(--ui-brand)}
[data-source-result=bound] strong {color:var(--ui-success)}
[data-source-result=pending] strong,[data-binding-error] {color:var(--ui-warning)}
</style>
