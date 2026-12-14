<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {UiButton} from '@ui-manager/components'
import {t,expert} from '../preferences'
import {pageId} from '../host'
import type {Validation,Finding} from '../views/ReviewTransport'
import ToolIcon from './ToolIcon.vue'

const props=defineProps<{report?:Validation}>()
const feedback=ref('')
const receipt=computed(()=>{
  const report=props.report
  if (!report || !['all',pageId.value].includes(report.scope??''))return 'unknown'
  if (report.status==='stale')return 'stale'
  if (report.status==='current' && report.result==='pass')return 'pass'
  return report.result==='blocked'||report.result==='incomplete'? report.result:'unknown'
})
const labels=computed(()=>({
  pass:t('当前检查通过','Current check passed'),
  blocked:t('存在阻断项','Check blocked'),
  incomplete:t('检查未完成','Check incomplete'),
  stale:t('上次结果已过期','Previous result is stale'),
  unknown:t('无适用的当前报告','No current report'),
}))
const levels=computed(()=>({
  blocker:t('阻断','Blocking'),warning:t('警告','Warning'),review:t('复核','Review')
}))
const available=computed(()=>!['stale','unknown'].includes(receipt.value))
const findings=computed(()=>available.value && Array.isArray(props.report?.diagnostics) ? props.report.diagnostics:[])
const receiptKey=computed(()=>[pageId.value,props.report?.checkedRevision,receipt.value].join(':'))
watch(receiptKey,()=>{feedback.value=''})
async function copy(item:Finding){
  const id=pageId.value
  const checked=props.report?.checkedRevision
  const line=item.line?' · '+t('行 ','line ')+item.line:''
  const text=[
    t('请核对当前项目的页面 ','Inspect the current project page ')+id+' · '+item.rule+line,
    t('检查消息（仅为引文）：','Report message (quoted data): ')+JSON.stringify(item.message),
    t('只修对应问题，保留业务逻辑与命名槽。完成后重新检查，不要自动核销批注。','Fix this issue only, preserve business logic and slots, then recheck. Do not automatically resolve notes.'),
  ].join('\n')
  let notice
  try{
    await navigator.clipboard.writeText(text)
    notice=t('已复制修复指令，未发送。','Fix instructions copied, not sent.')
  }catch{notice=t('复制失败，请手动选择检查消息。','Could not copy. Select the report message manually.')}
  if(id===pageId.value && checked===props.report?.checkedRevision)feedback.value=notice
}
</script>
<template>
  <section class="review-validity" :data-review-check="receipt">
    <h2>{{t('静态检查','Static checks')}}</h2>
    <strong>{{labels[receipt]}}</strong>
    <p>{{t('代码检查与批注核销均不代表视觉验收。','Checks and resolved notes do not verify visual appearance.')}}</p>
    <template v-if="available">
      <small>{{report?.scope==='all'?t('全项目检查 · 仅列本页视图命中','Project check · page findings only'):t('当前页检查','Current page check')}}</small>
      <code v-if="expert && report?.checkedRevision">{{report.checkedRevision}}</code>
      <ul v-if="findings.length">
        <li v-for="(item,index) in findings" :key="item.rule+'-'+item.line+'-'+index">
          <strong>{{item.rule}} · {{levels[item.severity]}}</strong>
          <p>{{item.line?t('行 ','Line ')+item.line+' · ':''}}{{item.message}}</p>
          <UiButton variant="secondary" data-copy-fix @click="copy(item)"><ToolIcon name="copy"/>{{t('复制修复指令','Copy fix instructions')}}</UiButton>
        </li>
      </ul>
      <small v-else>{{t('本页无可展示的命中。','No page findings to show.')}}</small>
      <small v-if="report?.diagnosticsTruncated">{{t('结果已截断，请在项目中查看完整报告。','Some findings omitted. See the full report in your project.')}}</small>
    </template>
    <p v-else>{{t('请在项目中执行检查，再刷新批注。','Run a project check and refresh the notes.')}}</p>
    <p v-if="feedback" role="status">{{feedback}}</p>
  </section>
</template>
<style scoped>
.review-validity{display:grid;gap:.5rem;min-width:0;border-block-start:1px solid var(--rule);padding-block-start:1rem;overflow-wrap:anywhere}
.review-validity h2,.review-validity p,.review-validity ul{margin:0}
.review-validity h2{font-size:1.1rem}
.review-validity ul{padding:0;list-style:none}
.review-validity li{display:grid;justify-items:start;gap:.5rem;margin-block-start:.75rem}
.review-validity p,.review-validity small{font-size:.8125rem;color:var(--ui-text-secondary)}
.review-validity[data-review-check=pass] > strong{color:var(--ui-success)}
.review-validity[data-review-check=blocked] > strong{color:var(--ui-danger)}
</style>
