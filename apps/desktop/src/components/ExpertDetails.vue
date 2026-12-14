<script setup lang="ts">
import { computed } from 'vue'
import { context, diagnostics, pageId, project, status } from '../host'
import { inspectDetails } from '../expert'
import { t } from '../preferences'

const report = computed(() => inspectDetails(project.value, pageId.value, context.value, diagnostics.value?.checks))
const unknown = computed(() => t('未读取','Not available'))
const checks = computed(() => ({
  project:t('简报','Brief'), lock:t('版本锁','Asset lock'), layout:t('布局','Layouts'),
  cli:t('命令行','CLI'), writable:t('写入预检','Write preflight'),
}))
</script>

<template>
  <section class="expert-details" aria-labelledby="expert-heading">
    <header>
      <h2 id="expert-heading">{{ t('技术详情','Technical details') }}</h2>
      <p>{{ t('仅展示更多信息，不更改项目权限或检查规则。','More detail only. Permissions and checks stay the same.') }}</p>
    </header>
    <template v-if="project?.ready">
      <dl class="facts">
        <div><dt>{{ t('项目修订','Project revision') }}</dt><dd>{{ project.revision || unknown }}</dd></div>
        <div><dt>{{ t('编译目标','Compiler target') }}</dt><dd>{{ project.target }} · {{ report.version || unknown }}</dd></div>
        <div><dt>{{ t('锁定资源数','Locked assets') }}</dt><dd>{{ report.count ?? unknown }}</dd></div>
        <div><dt>{{ t('当前门禁','Gate level') }}</dt><dd>{{ project.gate || unknown }}</dd></div>
      </dl>
      <details>
        <summary>{{ t('版本锁与诊断','Asset lock and diagnostics') }}</summary>
        <p><code>.ui-manager/lock.json · SHA-256</code></p>
        <code class="digest">{{ report.digest || unknown }}</code>
        <dl class="facts">
          <div v-for="item in report.checks" :key="item.key">
            <dt>{{ checks[item.key] }} · <code>{{ item.key }}</code></dt>
            <dd>{{ item.passed === true ? t('通过','Passed') : item.passed === false
              ? t('未通过','Failed') : t('未检查','Not checked') }}</dd>
          </div>
        </dl>
      </details>
      <details v-if="report.decisions">
        <summary>{{ t('页面决策','Page decisions') }} · {{ report.decisions.page }} · JSON</summary>
        <p v-if="!report.decisions.complete">{{ t('仅显示已返回的部分布局。','Only the returned portion of this layout is shown.') }}</p>
        <pre data-decisions>{{ JSON.stringify(report.decisions, null, 2) }}</pre>
      </details>
      <p v-else>{{ t('还没有当前页面的上下文。','No context loaded for this page.') }}</p>
      <details v-if="report.commands.length">
        <summary>{{ t('命令行复查','CLI checks') }}</summary>
        <p>{{ t('以下命令要求 PATH 中已有 UI-Manager。前两条针对所选页面，最后一条检查整个项目。请从项目根目录运行；安装版可在“连接 Agent”确认项目配置后查看完整路径命令。','Run from the project root only if UI-Manager is on PATH. The first two commands target this page; the last checks the project. Windows users can approve project settings under Connect agent for full-path commands.') }}</p>
        <pre data-cli>{{ report.commands.join('\n') }}</pre>
      </details>
    </template>
    <p v-else>{{ t('打开受管理的项目后，可在这里核对版本锁、页面决策与检查结果。','Open a managed project to inspect locked assets, page decisions and checks.') }}</p>
    <small v-if="status?.appVersion">{{ t('桌面端版本','Desktop version') }} · {{ status.appVersion }}</small>
  </section>
</template>

<style scoped>
.expert-details { min-width: 0; display: grid; gap: .625rem; overflow-wrap: anywhere }
.expert-details header p, .expert-details :deep(details p) { margin-block: .25rem; font-size: .8125rem }
.facts { display: grid; gap: .75rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem),1fr)); margin-block: .5rem }
.facts dd { font-weight: 550; font-variant-numeric: tabular-nums }
.expert-details :deep(details) { min-width: 0; border-block-start: 1px solid var(--ui-border-subtle); padding-block-start: .4rem }
.expert-details :deep(summary) { padding-block: .375rem; cursor: pointer; font-weight: 550; color: var(--ui-brand) }
.expert-details :deep(pre), .expert-details code { font: .8125rem/1.55 var(--ui-mono); white-space: pre-wrap; overflow-wrap: anywhere }
.expert-details :deep(pre) { max-block-size: 24rem; overflow: auto; background: var(--ui-bg-subtle); padding: .75rem; margin-block: .5rem; border-radius: var(--ui-control-radius) }
</style>
