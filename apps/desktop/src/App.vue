<script setup lang="ts">
import { computed, nextTick, onMounted, provide, ref, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWindowControls } from './windowControls'
import { UiButton } from '@ui-manager/components'
import ToolIcon from './components/ToolIcon.vue'
import BrandMark from './components/BrandMark.vue'
import AppShell from './ui-gen/app-shell.layout.vue'
import WorkspaceGuide from './components/workspace/WorkspaceGuide.vue'
import ProjectPicker from './components/ProjectPicker.vue'
import { navigation } from './shell'
import { usePreviewLifetime } from './review/useSharedPreview'
import ConnectView from './views/ConnectView.vue'
import { appearance, dark, t, toggleTheme, collapsed } from './preferences'
import { chooseProject, choosing, dirty, writing, native, project, projectError, status, readStatus, recoveryNeeded } from './host'

const route = useRoute()
const router = useRouter()
usePreviewLifetime()
const section = computed(() => route.name === 'review' ? 'studio' : route.name)
const needsProject = computed(() => section.value === 'studio' && (!project.value?.ready || (route.name==='studio' && project.value.readOnly)))
provide('open-private-library', () => router.push('/sources'))
const { available, focused, maximized, windowError, control, drag } = useWindowControls()
const maximizeLabel = computed(() => maximized.value ? t('还原窗口','Restore window') : t('最大化','Maximize'))
const toggleLabel = computed(() => collapsed.value ? t('展开导航','Expand navigation') : t('折叠导航','Collapse navigation'))
const syncTip=ref(false)
watch(syncTip,(open,_,cleanup)=>{
  if(!open)return
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')syncTip.value=false}
  window.addEventListener('keydown',escape)
  cleanup(()=>window.removeEventListener('keydown',escape))
})
watch(()=>route.name,()=>{syncTip.value=false})
const activeView = ref<{ syncReason?:string; syncLabel?:string; revealGuide?:()=>void; canUndo?: boolean; canSync?: boolean; undo?: () => void; sync?: () => void }>()
const themeLabel = computed(() => dark.value ? t('切换到浅色','Switch to light') : t('切换到深色','Switch to dark'))
const themeAction = computed(() => [
  dark.value ? t('当前深色','Dark now') : t('当前浅色','Light now'),
  ...(appearance.value==='system' ? [t('跟随系统','System')] : []),
  themeLabel.value,
].join(' · '))
watchEffect(() => {
  document.title = (route.meta.title?.() ?? t('工作台', 'Workbench')) + ' · UI-Manager'
})
const switcher=ref<HTMLElement>()
function switchProject(key?:string){
  switcher.value?.hidePopover()
  void chooseProject(false,key)
}
const surface = ref<HTMLElement>()
let previous = project.value
watch(choosing,async inPicker=>{
  if (inPicker) { previous = project.value;return }
  if (previous === project.value) return
  previous = null
  const selected = project.value
  if (selected && !selected.ready && !selected.readOnly && route.name !== 'connect' && !needsProject.value) {
    await router.push({ name: 'connect' })
    if (project.value !== selected || router.currentRoute.value.name !== 'connect') return
  }
  await nextTick()
  window.scrollTo({top:0,behavior:'instant'})
  document.querySelector('.ui-shell > main')?.scrollTo({top:0,behavior:'instant'})
  const heading = surface.value?.querySelector('h1')
  if (!heading) return
  heading.tabIndex=-1
  heading.focus({preventScroll:true})
},{flush:'sync'})
onMounted(readStatus)
</script>

<template>
  <AppShell :class="{ compact: collapsed }">
    <template #topbar>
      <header class="workspace-bar" :data-focused="focused">
        <div class="brand">
          <BrandMark />
          <strong>UI-Manager</strong>
        </div>
        <div class="workspace-id">
          <button class="rail-toggle" type="button" aria-controls="primary-rail" :aria-expanded="!collapsed"
            :aria-label="toggleLabel" :title="toggleLabel" @click="collapsed = !collapsed">
            <ToolIcon :name="collapsed ? 'expand' : 'collapse'" />
          </button>
          <button v-if="project && native" data-choose-project type="button" class="switch-project" :aria-busy="choosing"
            :aria-disabled="choosing || writing || dirty" :disabled="writing || dirty"
            :aria-label="t('切换项目：','Switch project: ')+project.name" :title="t('切换项目：','Switch project: ')+project.name"
            :popovertarget="status?.recentProjects?.length?'recent-projects':undefined" @click="!status?.recentProjects?.length && switchProject()"><ToolIcon name="folder"/><strong>{{ project.name }}</strong><ToolIcon name="chevron-down" size="1rem"/></button>
          <strong v-else>{{ project?.name ?? t('未打开项目','No project open') }}</strong>
          <div v-if="project && native" id="recent-projects" ref="switcher" popover="auto">
            <WorkspaceGuide @open="switchProject" />
            <UiButton variant="secondary" :disabled="choosing || writing || dirty" @click="switchProject()">{{t('选择其他项目文件夹…','Choose another project folder…')}}</UiButton>
          </div>
          <span v-if="project">{{ project.target }}</span>
          <span v-if="project?.ready" :title="t('项目门禁', 'Project gate')">{{ project.gate }}</span>
        </div>
        <div v-if="available" class="drag-space" data-window-drag aria-hidden="true" @mousedown="drag"></div>
        <div class="workspace-tools">
          <RouterLink v-if="route.name!=='connect' && project?.ready" class="project-checks-link" to="/connect" :title="t('工作区诊断','Workspace checks')" :aria-label="t('工作区诊断','Workspace checks')">
            <ToolIcon name="activity" size="1rem" /><span>{{ t('工作区诊断','Workspace checks') }}</span>
          </RouterLink>
          <template v-if="route.name === 'studio' && project?.ready && !project.readOnly">
            <UiButton variant="secondary" :disabled="!activeView?.canUndo" @click="activeView?.undo?.()"><ToolIcon name="undo" />{{ t('撤回', 'Undo') }}</UiButton>
            <div class="sync-explain" @mouseleave="syncTip=false" @keydown.esc="syncTip=false">
              <button type="button" data-sync-help @mouseenter="syncTip=true" aria-describedby="sync-reason"
                @focus="syncTip=true" @blur="syncTip=false" @click="syncTip=false;activeView?.revealGuide?.()">
                <ToolIcon name="unknown" size="1rem" />{{activeView?.syncLabel || t('查看说明','How to sync')}}
              </button>
              <span v-if="syncTip" role="tooltip">{{activeView?.syncReason}}</span>
            </div>
            <UiButton data-sync-layout @pointerenter="syncTip=true" @pointerleave="syncTip=false" :disabled="!activeView?.canSync" aria-describedby="sync-reason" @click="activeView?.sync?.()"><ToolIcon name="sync" />{{ t('同步布局', 'Sync layout') }}</UiButton>
          </template>
        </div>
        <div v-if="available" class="window-controls" role="group" :aria-label="t('窗口控制','Window controls')">
          <button type="button" data-window-action="minimize" :aria-label="t('最小化','Minimize')" :title="t('最小化','Minimize')" @click="control('minimize')">
            <ToolIcon name="minimize" size="1rem" />
          </button>
          <button type="button" data-window-action="maximize" :aria-label="maximizeLabel" :title="maximizeLabel" @click="control('toggleMaximize')">
            <ToolIcon :name="maximized ? 'restoreWindow' : 'maximize'" size="1rem" />
          </button>
          <button type="button" data-window-action="close" :aria-label="t('关闭窗口','Close window')" :title="t('关闭窗口','Close window')" @click="control('close')">
            <ToolIcon name="close" size="1rem" />
          </button>
        </div>
      </header>
    </template>
    <template #navigation>
      <aside id="primary-rail">
        <nav class="workspace-rail" :aria-label="t('主导航', 'Main navigation')">
          <div v-for="group in navigation" :key="group.title" role="group" :aria-label="group.title"
            :class="group.system ? 'rail-tools' : 'rail-group'">
            <span class="rail-heading">{{ group.title }}</span>
            <button v-if="group.system" type="button" data-appearance-toggle :aria-label="themeAction" :title="themeAction" @click="toggleTheme">
              <ToolIcon :name="dark ? 'sun' : 'moon'" /><span class="rail-label">{{ themeLabel }}</span>
            </button>
            <RouterLink v-for="item in group.items" :key="item.id" custom v-slot="{href,navigate}"
              :to="item.id==='studio' && project?.readOnly ? '/review' : item.path">
              <a :href="href" @click="navigate" :class="{ 'settings-open': item.id === 'settings' }"
                :aria-current="section===item.id ? 'page' : undefined" :title="item.title" :aria-label="item.title">
                <ToolIcon :name="item.icon" /><span class="rail-label">{{ item.title }}</span>
              </a>
            </RouterLink>
          </div>
        </nav>
      </aside>
    </template>
    <template #current-view>
      <div ref="surface" class="route-surface" :data-view="route.name">
        <div v-if="windowError" role="alert" class="window-alert">
          {{ t('窗口操作未完成，请重试。','Window action unavailable. Try again.') }}
          <button type="button" :aria-label="t('关闭提示','Dismiss message')" @click="windowError=false"><ToolIcon name="close" size="1rem"/></button>
        </div>
        <p v-if="projectError==='open' && route.name!=='connect'" role="alert" class="project-error">{{t('无法打开该项目，请重新选择项目文件夹。','Could not open this project. Choose its folder again.')}}</p>
        <p v-if="recoveryNeeded" role="alert" class="project-error">{{ t('检测到上次写入中断。请先备份项目，完成恢复后重新选择项目。','A previous write was interrupted. Back up and recover the project, then select it again.') }}</p>
        <RouterView v-slot="{ Component }">
          <KeepAlive :key="project?.id ?? 'empty'" :include="project ? ['ConnectView','StudioView'] : ['ConnectView','LibraryView']">
            <component :is="needsProject ? ConnectView : Component" ref="activeView" />
          </KeepAlive>
        </RouterView>
      </div>
    </template>
    <template #settings><ProjectPicker /></template>
  </AppShell>
</template>

<style scoped>
.switch-project {anchor-name:--project-button}
#recent-projects {position:fixed;position-anchor:--project-button;inset:3.25rem auto auto 1rem;inset-inline-start:clamp(1rem,anchor(left),100vw - 21rem);margin:0;inline-size:min(20rem,100vw - 2rem);max-block-size:calc(100dvh - 5rem);padding:1rem;background:var(--paper);color:var(--ui-text-primary);border:1px solid var(--rule);border-radius:var(--panel-radius);overflow:auto}
.sync-explain { position:relative }
.sync-explain button { color:var(--ui-brand); white-space:nowrap }
.sync-explain span { position:absolute; inset-inline-end:0; inset-block-start:100%; inline-size:min(18rem,50vw); padding:.75rem; line-height:1.55; color:var(--ui-text-primary); background:var(--ui-bg-elevated); border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius) }
@media(max-width:66rem) { .sync-explain {display:none} }
</style>
