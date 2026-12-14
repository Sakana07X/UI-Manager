<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { UiButton, UiDialog } from '@ui-manager/components'
import { folderChoices, answerFolder, type Candidate } from '../host'
import { t } from '../preferences'
import ToolIcon from './ToolIcon.vue'

const open = computed({
  get: () => !!folderChoices.value,
  set: (value:boolean) => { if (!value) answerFolder(null) },
})
const hasOptions = computed(() => !!folderChoices.value?.items.length)
const query=ref('')
const search=ref<HTMLInputElement>()
watch(folderChoices,()=>{query.value=''})
const matches=computed(()=>{
  const terms=query.value.trim().toLowerCase().split(/\s+/)
  return folderChoices.value?.items.filter(item=>{
    const path=(item.folder==='.' ? '' : item.folder+'/')+(item.entry ?? '')
    return terms.every(term=>path.toLowerCase().includes(term.replaceAll('\\','/')))
  }) ?? []
})
function clearSearch() {
  query.value=''
  search.value?.focus()
}
const manual = computed(() => folderChoices.value?.items.some(item=>item.basis==='manual'))
const title = computed(() => {
  if (manual.value) return t('选择应用或页面入口','Choose an app or page')
  if (hasOptions.value) return t('选择项目','Choose a project')
  if (['views','entry','components'].includes(folderChoices.value?.reason ?? ''))
    return t('找到 Vue 3，入口待确认','Vue 3 found. Entry unclear')
  return t('未能打开项目','Could not open project')
})
function evidence(item:Candidate) {
  if (item.kind==='managed') return t('已有 UI-Manager 配置','Configured UI-Manager project')
  const framework=item.framework==='nuxt' ? 'Nuxt' : 'Vue 3'
  const reason = {
    managed: '', pages:t('页面目录','Pages directory'), app:t('应用根组件','Root component'),
    router:t('静态路由引用','Static route reference'), vite:t('应用启动入口','App entry'),
    manual:t('按目录或文件名推测，需你确认','Folder or filename match · verify manually'),
  }[item.basis ?? 'managed']
  const count = item.pageCount && item.pageCount>1 ? t('共 '+item.pageCount+' 页，首个文件如下',item.pageCount+' pages, first file below') : ''
  return [framework,reason,count].filter(Boolean).join(' · ')
}
const explanation = computed(() => {
  switch (folderChoices.value?.reason) {
    case 'version': return t('未识别到明确的 Vue 3 或 Nuxt 3/4 依赖。请检查应用 package.json 中的 dependencies 或 devDependencies。','Check for Vue 3 or Nuxt 3/4 in the dependencies or devDependencies of the app package.json.')
    case 'views': return t('请核对应用中的 src/views、src/pages、src/App.vue，或 Nuxt 的 app/pages 目录。自定义入口或动态路由可能无法自动识别。','Check src/views, src/pages, src/App.vue or app/pages for Nuxt. Custom entries and dynamic routes may not be detected.')
    case 'components': return t('发现了 Vue 文件，但无法判断哪些是页面。请检查应用的路由入口或页面目录；不会把普通组件直接当成页面。','Vue files were found, but none could be verified as pages. Check the router entry or page directory. Components are not imported automatically.')
    case 'entry': return t('无法从静态引用定位页面。请核对路由或应用入口指向的 .vue 文件。动态表达式不会被执行。','No page could be verified from static references. Check the .vue files referenced by the router or app entry. Dynamic expressions are not executed.')
    case 'limit': return t('扫描达到限制，无法确定其余目录或文件中是否还有可用页面。','The scan reached its limit. Other files or folders may contain pages.')
    case 'invalid': return t('项目清单不完整、格式异常或过大。请检查 package.json 和已有的 .ui-manager.json。','A manifest is malformed, incomplete or too large. Check package.json and any .ui-manager.json.')
    case 'managed': return t('发现已有配置，但未能验证 Vue 3 项目和锁文件。请检查 .ui-manager.json 与 .ui-manager/lock.json，不要删除现有配置。','An existing project could not be verified. Check .ui-manager.json and .ui-manager/lock.json. Keep both files intact.')
    case 'partial': return t('发现已有的管理目录或生成文件。请先检查配置是否完整，当前文件不会被覆盖。','Existing management or generated files were found. Check the configuration. Nothing was replaced.')
    case 'blocked': return t('无法安全读取此目录。请直接选择本机的项目文件夹，避开链接、系统目录和应用数据目录。','Choose a readable local project folder, not a link, system directory or desktop data folder.')
    case 'changed': return t('目录已变更或选择已过期。请重新选择项目文件夹。','The folder changed or this selection expired. Choose the project folder again.')
    case 'runtime': return t('本机运行组件未通过验证。请检查 UI Manager 安装是否完整。','The local runtime could not be verified. Check the UI Manager installation.')
    case 'setup': return t('暂时无法生成安全的接入预览。请检查页面格式与现有配置。','Could not prepare a setup preview. Check page formats and existing configuration.')
    case 'unsupported': return t('暂时无法确认可接入的项目。请核对 Vue 3 或 Nuxt 的版本声明、页面文件名和路由引用。','Could not verify an app. Check the Vue 3 or Nuxt version, page filenames and route references.')
    default: return t('检查范围内未发现可打开的项目。请选择含 package.json 的 Vue 3 应用目录，或含 .ui-manager.json 的项目目录。','No project was found in the folders checked. Choose the Vue 3 app containing package.json or a project containing .ui-manager.json.')
  }
})
</script>

<template>
  <UiDialog v-model:open="open" data-workspace-picker :title="title" :close-label="t('关闭','Close')">
    <section v-if="folderChoices" class="folder-choices">
      <p v-if="manual" data-picker-reason>{{ t('以下路径相对于所选目录。候选文件可能只是组件，选中后只预览单页接入方案，不会写入。','Paths are relative to your folder. A file may be a component. Selecting one previews setup for a single page without writing.') }}</p>
      <p v-else-if="hasOptions">{{ t('路径相对于所选文件夹。选择项目不会自动初始化。','Paths are relative to the folder you chose. Setup requires separate confirmation.') }}</p>
      <p v-else role="alert" data-picker-reason>{{ explanation }}</p>
      <p v-if="folderChoices.truncated || folderChoices.reason==='limit'" data-scan-limited class="limit">
        <ToolIcon name="warning" size="1rem"/>
        {{ t('仅检查了部分内容。子应用最多向下查 3 层，最多列出 8 项。未列出时可直接选应用目录。','Partial scan. Up to 3 levels of subfolders and 8 results. Choose the app folder directly if it is missing.') }}
      </p>
      <div v-if="folderChoices.items.length > 1" class="candidate-filter">
        <input ref="search" v-model="query" type="search" autocomplete="off" spellcheck="false" data-picker-search
          :aria-label="t('按相对路径筛选候选项','Filter candidates by relative path')"
          :placeholder="t('在候选路径中筛选','Filter candidate paths')" />
        <button v-if="query" type="button" data-picker-clear @click="clearSearch">{{t('清空','Clear')}}</button>
        <small v-if="query" role="status">{{matches.length ? matches.length+' / '+folderChoices.items.length : t('当前候选中没有匹配的路径。','No matching path in these candidates.')}}</small>
      </div>
      <button v-for="item in matches" :key="item.id" type="button" data-project-candidate @click="answerFolder(item.id)">
        <ToolIcon :name="item.basis==='manual' ? 'code' : 'folder'" />
        <span>
          <strong v-if="item.basis==='manual'" data-candidate-entry><bdi>{{ item.folder==='.' ? item.entry : item.folder+'/'+item.entry }}</bdi></strong>
          <strong v-else><bdi>{{ item.folder==='.' ? t('所选文件夹','Selected folder') : item.folder }}</bdi></strong>
          <small data-candidate-basis>{{ evidence(item) }}</small>
          <code v-if="item.entry && item.basis!=='manual'" data-candidate-entry><bdi>{{ item.entry }}</bdi></code>
          <small v-if="item.skippedPages" data-skipped-pages>{{ t('另有 '+item.skippedPages+' 个非常规页面暂未纳入。','Nonstandard pages excluded: '+item.skippedPages) }}</small>
        </span>
        <ToolIcon name="chevron-right" size="1rem"/>
      </button>
    </section>
    <template #footer>
      <UiButton variant="secondary" data-picker-cancel @click="answerFolder(null)">{{ t('取消','Cancel') }}</UiButton>
      <UiButton data-picker-retry @click="answerFolder('retry')">{{ t('另选文件夹','Choose another folder') }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
[data-workspace-picker] { inline-size:min(33rem,100% - 2rem); overflow-wrap:anywhere }
[data-workspace-picker][open] { display:grid; grid-template-rows:auto minmax(0,1fr) auto }
[data-workspace-picker] :deep(.uic-body) { overflow-y:auto; overscroll-behavior:contain; padding:.35rem; margin:.55rem -.35rem }
[data-workspace-picker] :deep(footer) { flex-wrap:wrap }
.folder-choices { display:grid; gap:.65rem; font-size:.875rem; line-height:1.55; grid-template-columns:minmax(0,1fr) }
.folder-choices p { margin:0; color:var(--ui-text-secondary) }
.folder-choices button { display:flex; align-items:center; text-align:start; gap:.75rem; padding:.75rem; border:1px solid var(--ui-border-default); background:var(--ui-bg-elevated); color:var(--ui-text-primary); border-radius:var(--ui-control-radius); overflow-wrap:anywhere }
.folder-choices button:is(:hover,:focus-visible) { border-color:var(--ui-brand); background:var(--accent-wash) }
.candidate-filter {display:flex; flex-wrap:wrap; gap:.4rem}
.candidate-filter input {flex:1; min-inline-size:0; padding:.55rem .7rem; border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); color:var(--ui-text-primary); background:var(--ui-bg-elevated); font:inherit}
.candidate-filter input::-webkit-search-cancel-button {display:none}
.candidate-filter button {padding:.4rem .6rem; color:var(--ui-brand)}
.candidate-filter small {flex-basis:100%}
.folder-choices span { display:grid; min-width:0; flex:1; gap:.2rem }
.folder-choices small,.folder-choices code,.limit { color:var(--ui-text-secondary); font-size:.8125rem; white-space:normal }
.limit { display:flex; align-items:baseline; gap:.5rem; padding:.6rem; background:var(--ui-bg-subtle); border-radius:var(--ui-control-radius) }
</style>
