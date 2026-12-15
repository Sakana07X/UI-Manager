<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from 'vue'
import McpHelp from '../components/McpHelp.vue'
import WorkspaceGuide from '../components/WorkspaceGuide.vue'
import { useRoute } from 'vue-router'
import { UiButton, UiCard } from '@ui-manager/components'
import ToolIcon from '../components/ToolIcon.vue'
import ConnectLayout from '../ui-gen/connect.layout.vue'
import ProjectPages from '../components/ClientLab.vue'
import Diagnostics from '../components/Diagnostics.vue'
import ActivityPanel from '../components/ActivityPanel.vue'
import TaskUsage from '../components/TaskUsage.vue'
import ExpertDetails from '../components/ExpertDetails.vue'
import { expert, t } from '../preferences'
import { chooseProject, choosing, dirty, native, project, projectError, recoveryNeeded, validInitialFiles } from '../host'
const route = useRoute()
const agentOpen = ref(false)
const setupFiles = computed(() => {
  const plan = project.value
  return plan && !plan.ready && validInitialFiles(plan,plan.setup?.files,true) ? plan.setup!.files : undefined
})
const trigger = ref<HTMLButtonElement>()
function closeAgent() {
  agentOpen.value = false
  trigger.value?.focus()
}
watch([() => project.value?.id, () => project.value?.revision, () => project.value?.ready,
  () => project.value?.readOnly, choosing, () => route.name], () => {agentOpen.value = false})
onDeactivated(() => {agentOpen.value = false})
</script>

<template>
  <section class="project-home" :data-project-state="!project ? 'empty' : project.ready ? 'ready' : 'setup'">
    <header class="intro">
      <h1>{{ t('项目工作区','Workspace') }}</h1>
      <button type="button" ref="trigger" data-connect-agent :aria-expanded="agentOpen"
        :aria-controls="agentOpen ? 'agent-setup' : undefined" :disabled="choosing"
        @click="agentOpen=!agentOpen" @keydown.esc="closeAgent">
        <ToolIcon name="connect" size="1rem" />{{ t('连接 Agent','Connect agent') }}
        <ToolIcon :name="agentOpen ? 'chevron-down' : 'chevron-right'" size=".875rem" />
      </button>
      <WorkspaceGuide v-if="project?.ready && !project.readOnly && !recoveryNeeded" />
    </header>
    <McpHelp v-if="agentOpen" @close="closeAgent" />
    <p v-if="!project?.ready && (route.name==='studio' || route.name==='review')" data-project-next role="status" class="studio-note">
      {{ route.name==='studio' ? t('打开项目并完成接入后，将自动进入页面编排。','Open and set up a project to continue to Studio.')
        : t('打开项目并完成接入后，将自动进入结构预览与批注。','Open and set up a project to preview and annotate pages.') }}
    </p>
    <p v-if="dirty" role="status">{{ t('请先在页面编排中同步或放弃当前修改，再切换项目。','Sync or discard your changes in Studio before switching projects.') }}</p>
    <p v-if="projectError==='cancelled'" role="status" data-project-cancelled>{{ t('已取消，项目未修改。','Cancelled. Project unchanged.') }}</p>
    <p v-else-if="projectError" role="alert" class="project-error">
      {{ projectError === 'setup'
        ? t('未完成初始化。请重新打开项目，检查文件状态和写入权限。','Setup did not finish. Reopen the project and check file status and permissions.')
        : t('无法打开。请选择包含 Vue 3 页面或 UI-Manager 配置的项目根目录。','Select the project root with Vue 3 pages or an existing UI-Manager configuration.') }}
    </p>
    <div v-if="!project" class="project-starter">
      <div>
        <svg class="starter-symbol" viewBox="0 0 240 126" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">
          <g stroke-linejoin="round" stroke-linecap="round">
            <path d="M27 56h32m122 0h32M120 7v112" stroke-dasharray="3 5" opacity=".38" />
            <rect x="70" y="26" width="116" height="76" rx="7" fill="var(--accent-wash)" />
            <rect x="54" y="15" width="116" height="76" rx="7" fill="var(--paper)" />
            <path d="M54 32h116M81 32v59" />
            <path d="M64 24h.2m6 0h.2m6 0h.2" stroke-width="3" />
            <path d="M63 43h9m-9 9h9m-9 9h9" />
            <rect x="92" y="42" width="67" height="15" rx="3" fill="var(--accent-wash)" />
            <path d="M93 67h27m-27 9h15" opacity=".6" />
            <path d="M123 67a5 5 0 0 1 5-5h18l7 7h28a5 5 0 0 1 5 5v34h-63z" fill="var(--paper)" />
            <path d="M132 83a5 5 0 0 1 5-4h55a3 3 0 0 1 3 4l-7 22a5 5 0 0 1-5 4h-60z" fill="currentColor" />
            <path d="M153 94h12m-6-6v12" stroke="var(--ui-text-inverse)" stroke-width="2" />
          </g>
        </svg>
        <h2>{{ t('打开本地项目','Open a local project') }}</h2>
        <ol class="starter-steps">
          <li>{{ t('选择 Vue 3 项目','Choose a Vue 3 project') }}</li>
          <li>{{ t('确认接入并生成初始布局','Confirm setup and create layouts') }}</li>
          <li>{{ t('编排布局或接入 Agent','Arrange layouts or connect an agent') }}</li>
          <li>{{ t('预览、批注与校验同步','Preview, annotate, check and sync') }}</li>
        </ol>
        <div class="actions">
          <UiButton data-choose-project :aria-disabled="!native || choosing" :disabled="!native" @click="chooseProject()">
            <ToolIcon name="folder" />{{ choosing ? t('等待选择…','Selecting…') : t('选择项目文件夹','Choose project folder') }}
          </UiButton>
          <RouterLink to="/library"><ToolIcon name="library" size="1rem"/>{{ t('浏览设计库','Design library') }}</RouterLink>
        </div>
        <p v-if="!native">{{ t('浏览器不能打开本机工作区，请使用桌面应用。','Use the desktop app to open a local workspace.') }}</p>
        <p class="starter-demo">{{ t('还没有本地项目？点「浏览设计库」查看参考与交互试点，或在 UI-Manager 源码根目录运行 ','No local project? Open Design library for references and interactive demos, or run ') }}<code>npm run demo:vue</code>{{ t(' 试用订单示例。',' from the UI-Manager source root to try the orders demo.') }}</p>
      </div>
      <details class="starter-help">
        <summary>{{t('首次接入会改动哪些文件？','What changes on first setup?')}}</summary>
        <p>{{ t('已有配置会直接载入，不会自动写入。首次接入会先列出页面和新增文件，确认后创建项目简报、版本锁、布局清单和初始布局，不修改业务页面。','Existing projects open without writes. First setup lists pages and new files. Confirm to create the brief, lock, manifest and initial layouts without changing source views.') }}</p>
        <code>.ui-manager.json</code> · <code>.ui-manager/lock.json</code> · <code>.ui-manager/generated.json</code> · <code>src/ui-gen/</code>
      </details>
    </div>
    <UiCard v-else-if="!project.ready" class="setup-review">
      <h2>{{ t('确认接入','Set up') }} · {{ project.name }} <small>{{project.pages.length}} {{t('个页面','pages')}}</small></h2>
      <p v-if="project.setup?.basis" data-setup-basis>
        <strong>{{ project.setup.framework==='nuxt' ? 'Nuxt' : 'Vue 3' }}</strong> ·
        {{ project.setup.basis==='manual' ? t('仅接入你选的这一个文件。请确认它是页面，而非可复用组件。','Only the file you selected is proposed. Check that it is a page, not a reusable component.')
          : project.setup.basis==='router' ? t('根据静态路由引用识别页面。','Pages identified from static route references.')
          : project.setup.basis==='vite' ? t('根据应用启动入口识别页面。','Page identified from the application entry.')
          : project.setup.basis==='pages' ? t('根据页面目录识别。','Identified in a pages directory.')
          : t('根据应用根组件识别。','Identified by the application root component.') }}
      </p>
      <p v-if="project.setup?.skippedPages" data-skipped-pages>{{ t('另有 '+project.setup.skippedPages+' 个非常规页面暂未纳入，不会为它们推断路由。','Nonstandard pages excluded: '+project.setup.skippedPages+'. No routes will be inferred for them.') }}</p>
      <p>{{ t('以下路由和布局由文件名推断，不会更改应用路由或业务页面。','These route and layout proposals come from file names. App routing and source views stay unchanged.') }}</p>
      <details :key="project.id" :open="project.pages.length<=5" class="setup-list">
        <summary>{{ t('查看识别到的页面','Review detected pages') }} · {{ project.pages.length }}</summary>
        <ul>
          <li v-for="entry in project.pages" :key="entry.id">
            <strong>{{ entry.title }}</strong><code>{{ entry.route }}</code>
            <code>{{ project.setup?.bindings?.find(b => b.id === entry.id)?.view }}</code>
          </li>
        </ul>
      </details>
      <div v-if="setupFiles" class="setup-plan" data-setup-plan>
        <h3>{{t('接入时生成初始布局','Create initial layouts during setup')}}</h3>
        <p>{{t('将新建项目简报、版本锁和布局清单','Create a project brief, lock and layout manifest')}} <code>.ui-manager/generated.json</code>{{t('，并把布局和公共资源写入',' and save layouts and shared resources in')}} <code>src/ui-gen/</code>{{t('。','.')}}</p>
        <details class="setup-list" data-setup-files>
          <summary>{{ t('查看全部新增文件','Review all new files') }} · {{setupFiles.length}}</summary>
          <ul><li v-for="file in setupFiles" :key="file"><code>{{ file }}</code></li></ul>
        </details>
        <p>{{ t('不会覆盖已有文件。生成布局不会自动绑定业务页面的插槽，接入后可把绑定要求复制给开发助手。','Existing files will not be overwritten. Setup does not bind source views to slots. You can copy binding instructions for your coding assistant afterwards.') }}</p>
      </div>
      <p v-else role="alert" class="project-error">{{t('文件清单不完整，请重新选择项目以获取完整预览。','The file list is incomplete. Select the project again for a fresh preview.')}}</p>
      <UiButton :aria-disabled="!project.review || !setupFiles || choosing" :disabled="!project.review || !setupFiles" data-project-setup @click="chooseProject(true)">
        {{ choosing ? t('等待系统确认…','Awaiting confirmation…') : t('确认接入并生成布局','Set up and create layouts') }}
      </UiButton>
    </UiCard>
    <UiCard v-else-if="project.readOnly" class="setup-review" data-retired-assets>
      <h2>{{ t('此项目以只读方式打开','This project is read-only') }}</h2>
      <p>{{ t('锁文件引用了已停用的设计资产。未替换资产或重新生成页面。请先备份，在副本中审阅并迁移依赖。','The lock references retired design assets. Nothing was replaced or regenerated. Back up the project and review dependencies in a copy before migrating.') }}</p>
      <ul><li v-for="asset in project.retiredAssets" :key="asset"><code>{{ asset }}</code></li></ul>
      <RouterLink to="/review">{{t('查看已有批注','Read existing notes')}}</RouterLink>
    </UiCard>
    <ConnectLayout v-else>
      <template #diagnostics><Diagnostics /></template>
      <template #clients><ProjectPages /></template>
      <template #activity><ActivityPanel /></template>
      <template #usage><TaskUsage /></template>
    </ConnectLayout>
    <ExpertDetails v-if="expert && !project?.readOnly" />
  </section>
</template>

<style scoped>
.project-starter {
  margin: clamp(1rem, 6dvh, 4rem) auto 0;
  max-inline-size: 36rem;
  text-align: center;
}
.starter-symbol {
  inline-size: min(100%, 16rem);
  color: var(--ui-brand);
  background: radial-gradient(var(--rule) .8px, transparent .9px) center / 12px 12px;
}
.project-starter h2 { font-size: clamp(1.375rem, 1rem + 1vw, 1.75rem); margin-block: 1rem .5rem }
.project-starter p { color: var(--ui-text-secondary); line-height: 1.7; text-wrap: balance }
.project-starter .actions { margin-block: 1.5rem .625rem; justify-content: center }
.starter-steps {
  display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:.625rem 1rem;
  text-align:start; padding-inline-start:1.75rem; font-size:.875rem; line-height:1.5;
}
.starter-steps li::marker { color:var(--ui-brand); font-weight:700 }
.project-starter .actions + p, .starter-demo { font-size: var(--small) }
.starter-demo code { color:var(--ui-text-primary); white-space:nowrap }
.project-starter a {
  display: inline-flex;
  gap: .5rem;
  align-items: center;
  justify-content: center;
  min-block-size: 2.25rem;
  padding-inline: .875rem;
  color: var(--ui-text-primary);
  background: var(--paper);
  border: 1px solid var(--rule);
  border-radius: var(--ui-control-radius);
  text-decoration: none;
  font-weight: 550;
}
.project-starter a:hover { background: var(--wash); border-color: var(--ui-border-default) }
.starter-help { margin: 1rem auto; font-size: var(--small); color: var(--ui-text-secondary) }
.starter-help summary { justify-content: center }
.starter-help p { text-align: start; margin-block-end: .5rem }
.setup-review { max-inline-size: 60rem; margin-block: var(--ui-gap); justify-items: start }
.setup-review p { color: var(--ui-text-secondary); margin: 0 }
.setup-review ul { padding: 0; margin: 0; list-style: none }
.setup-review li { display: flex; gap: .25rem 1rem; flex-wrap: wrap; padding-block: .5rem; border-block-start: 1px solid var(--rule) }
.setup-review li code { color: var(--ui-text-secondary) }
.setup-plan { padding: var(--ui-gap); background: var(--wash); border-radius: var(--ui-control-radius) }
.setup-plan p { line-height: 1.6; margin-block-start: .5rem }
.setup-review h3 { font-size: .9375rem }
.setup-list { inline-size: 100% }
.setup-list ul { max-block-size: min(32dvh, 18rem); overflow-y: auto; font-size: var(--small) }
.setup-plan code, .starter-help code { white-space: normal; overflow-wrap: anywhere }
@media (max-width: 40rem) {
  .intro { gap:.5rem }
  .project-starter { margin-block-start: 1rem }
  .starter-steps { grid-template-columns:1fr; inline-size:fit-content; margin-inline:auto; gap:.25rem }
  .project-starter .actions { display: grid; grid-template-columns: minmax(0, 1fr); margin-inline: auto; max-inline-size: 17rem }
}
@media (pointer: coarse) {
  .project-starter a, .intro button { min-block-size: 44px }
}
[data-connect-agent] {
  display:inline-flex; align-items:center; gap:.375rem; padding:.25rem .625rem; min-block-size:2rem;
  color:var(--ui-brand); font-weight:600; font-size:.875rem; border-radius:var(--ui-control-radius);
  border:1px solid var(--rule); background:var(--ui-bg-surface)
}
[data-connect-agent]:hover, [data-connect-agent]:focus-visible, [data-connect-agent]:active,
[data-connect-agent][aria-expanded=true] { background:var(--accent-wash) }
@media(max-width:25rem) { [data-connect-agent] { font-size:.8125rem; padding-inline:.4rem; gap:.25rem } }
</style>
