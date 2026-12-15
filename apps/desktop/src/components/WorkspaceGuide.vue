<script setup lang="ts">
import { computed, ref } from 'vue'
import { checkKeys } from '../expert'
import { diagnostics, project } from '../host'
import { t } from '../preferences'

const state = computed(() => {
  const report = diagnostics.value
  if (!report) return 'waiting'
  if (report.checks.layout === false && report.layoutDetail?.reason === 'manifest-missing') return 'missing'
  if (Object.values(report.checks).includes(false)) return 'failed'
  if (!checkKeys.every(key => report.checks[key] === true)) return 'incomplete'
  return project.value?.bindingStatus ?? 'confirmed'
})
const pending = computed(() => project.value?.bindingPending?.length)
const expanded = ref(false)
</script>

<template>
  <button v-if="state==='confirmed'" class="toggle" type="button" aria-controls="workspace-guide"
    :aria-expanded="expanded" @click="expanded=!expanded">{{t('下一步','Next steps')}}</button>
  <p id="workspace-guide" class="workspace-guide" role="status">
    <template v-if="state==='missing'">
      <strong>{{ t('缺少初始布局','Initial layouts missing') }}</strong>
      {{ t('先在下方「工作区诊断」预览并生成初始布局。','Preview and create initial layouts in Workspace checks below.') }}
    </template>
    <template v-else-if="state==='failed'">
      <strong>{{ t('工作区诊断未通过','Workspace checks failed') }}</strong>
      {{ t('请先在下方「工作区诊断」核查并处理异常项。','Review and resolve the issues in Workspace checks below.') }}
    </template>
    <template v-else-if="state==='incomplete'">
      {{ t('请在下方「工作区诊断」核对未确认项。','Review the unknown results in Workspace checks below.') }}
    </template>
    <template v-else-if="state==='pending'">
      <strong>{{ pending ? t(pending+' 页待核实插槽绑定','Pending slot checks · '+pending) : t('待核实插槽绑定','Pending slot checks') }}</strong>
      {{ t('在下方「项目页面」点「批量核对绑定」，或复制绑定说明给助手。','Select Check page bindings in Project pages below to bind in batches, or copy the instructions for your agent.') }}
    </template>
    <template v-else-if="state==='unverified'">
      <strong>{{ t('暂无匹配的构建记录','No matching build record') }}</strong>
      {{ t('可先在下方「项目页面」核对各页源码绑定，或刷新构建记录。','Check source bindings in Project pages below or refresh the build record.') }}
    </template>
    <template v-else-if="state==='confirmed'">
      <strong>{{ t('下一步','Next steps') }}</strong>
      {{ t('进入「页面编排」调整布局，到「页面批注」记录修改意见，或点右上角「连接 Agent」配置 Codex、DSH 或 MCP。','Edit layouts in Page studio, leave notes in Page review, or use Connect agent at the top right to set up Codex, DSH or MCP.') }}
    </template>
    <template v-else>{{ t('正在核对工作区状态，完成后将提示下一步。','Checking the workspace. Next steps will appear here.') }}</template>
  </p>
</template>

<style scoped>
.workspace-guide {
  flex-basis:100%; margin:0; padding:.625rem .875rem; border-radius:var(--ui-control-radius);
  background:var(--accent-wash); color:var(--ui-text-primary); font-size:.875rem; line-height:1.6;
}
strong { color:var(--ui-brand); margin-inline-end:.5rem }
.toggle { display:none }
@media (max-width:40rem) and (max-height:44rem) {
  .toggle { display:block; color:var(--ui-brand); background:none; border:0; font-size:.875rem; min-block-size:2rem }
  .toggle[aria-expanded=false] + p { display:none }
}
</style>
