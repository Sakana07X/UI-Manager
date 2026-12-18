<script setup lang="ts">
import { computed, nextTick, onActivated, provide, reactive, ref, watch, onDeactivated } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import WorkbenchModeBar from '../workbench/WorkbenchModeBar.vue'
import { useSharedPreview } from '../review/useSharedPreview'
import { UiBadge, UiButton, UiToolbar } from '@ui-manager/components'
import StudioLayout from '../ui-gen/studio.layout.vue'
import { lang, t } from '../preferences'
import { project as workspace, context, pageId, readStatus, statusUnavailable } from '../host'
import { studioLanguage } from '../workbench/language'
import ProposalPanel from '../workbench/ProposalPanel.vue'
import { type StudioBridge, studio } from '../workbench/bridge'
import { assetRevision } from '../assetBridge'
import { copy, type DocumentState, type DraftEvidence, type Review, type Page, type Row } from '../workbench/model'
import {readNotes} from './ReviewTransport'
import {openCounts} from '../review/useReviewNotes'
import PageOutline from '../workbench/PageOutline.vue'
import StudioTree from '../workbench/StudioTree.vue'
import StudioStage from '../workbench/StudioStage.vue'
import PaletteSynthesizer from '../workbench/PaletteSynthesizer.vue'
import StudioInspector from '../workbench/StudioInspector.vue'
import StudioReview from '../workbench/StudioReview.vue'
import ReplaceDraft from '../workbench/ReplaceDraft.vue'
import DraftSources from '../workbench/DraftSources.vue'
import { resolveSources } from '../workbench/sources'
import { useStudioTheme } from '../workbench/useStudioTheme'
import { useStudioDocument } from '../workbench/useStudioDocument'
import { useSyncGuide } from '../workbench/useSyncGuide'
import '../workbench/main.css'

const props = defineProps<{bridge?:StudioBridge}>()
provide(studioLanguage,lang)
const call:StudioBridge = (op,data) => (props.bridge ?? studio)(op,data)
const {project,draft,page,current,changed,loadedRevision,loadedAssets,evidence,evidenceStale,
  busy,status,failure,run,load}=useStudioDocument(call)
const localName = ref('')
const plan=reactive({fresh:false,name:'',id:'',newBrief:''})
const {imported,syncReason,syncLabel,canSync,canUndo}=useSyncGuide(project,draft,page,busy,changed)
const {theme,canvasTheme,seeds,colors,validSeeds,swatches,download}=useStudioTheme(project,draft)
const dialog=ref<InstanceType<typeof StudioReview>>()
const guide=ref<HTMLElement>()
const pageSearch=ref('')
const {link}=useSharedPreview()
const stage=ref<InstanceType<typeof StudioStage>>()
const active=ref('')
const visible=ref(true)
const counts=ref<Map<string,number>>()
const inspector=ref<InstanceType<typeof StudioInspector>>()
const truncated=ref(false)
watch(page,()=>{active.value=''})
onDeactivated(()=>{visible.value=false})
watch([visible,current,context],async ([shown,id,info],_,cleanup)=>{
  counts.value=undefined
  truncated.value=false
  if(!shown || info?.page!==id || !info.notes)return
  let valid=true
  cleanup(()=>{valid=false})
  const result=await readNotes(id).catch(()=>undefined)
  if(!valid || !result)return
  truncated.value=!!result.cursor
  if(!result.cursor)counts.value=openCounts(result.items)
},{immediate:true})
const area=ref<HTMLElement>()
const main=()=>area.value?.closest('main')
const columns=()=>Array.from(area.value?.querySelectorAll<HTMLElement>('.ui-block') ?? [])
let position:{top:number;page:string;draftPage:string;offsets:number[]}|undefined
onBeforeRouteLeave(to=>{
  position=to.name==='review' ? {top:main()?.scrollTop ?? 0,page:pageId.value,draftPage:current.value,offsets:columns().map(el=>el.scrollTop)} : undefined
})
onActivated(()=>{
  visible.value=true
  const saved=position
  position=undefined
  if(!saved || saved.page!==pageId.value)return
  const {top,draftPage}=saved
  if(draft.value?.pages.some(item=>item.id===draftPage))current.value=draftPage
  requestAnimationFrame(()=>{
    if(!area.value?.isConnected)return
    main()?.scrollTo({top,behavior:'instant'})
    columns().forEach((el,i)=>{el.scrollTop=saved.offsets[i] ?? 0})
  })
})
function revealGuide() {
  guide.value?.focus({preventScroll:true})
  guide.value?.scrollIntoView({block:'center'})
}
function locate(view:string) {
  const item=workspace.value?.pages.find(p=>p.view===view)
  if(!item || !draft.value?.pages.some(p=>p.id===item.id))return
  dialog.value?.close()
  pageSearch.value=''
  current.value=item.id
  void nextTick(revealGuide)
}
async function refreshBindings(){
  await readStatus()
  if(statusUnavailable.value)throw Error(t('暂时无法刷新绑定信息。','Could not refresh binding status.'))
  if(loadedRevision.value!==workspace.value?.revision) {
    if(changed.value)throw Error('STALE_REVISION')
    await load()
  }
  status.value=t('已更新项目摘要，实际写入前仍会核验绑定。','Project summary refreshed. Bindings will be checked again before writing.')
}
const replaceDraftDialog=ref<InstanceType<typeof ReplaceDraft>>()
function loadSavedDraft() {
  const doc=project.value
  if (busy.value || !doc?.saved) return
  const same = JSON.stringify(draft.value)===JSON.stringify(doc.saved)
    && JSON.stringify(evidence.value)===JSON.stringify(doc.savedEvidence)
  if (changed.value && !same) {
    replaceDraftDialog.value?.showModal()
    return
  }
  restoreDraft(true)
}
function restoreDraft(saved:boolean) {
  const doc=project.value
  if(!doc)return
  const model=saved?doc.saved:doc.draft
  if(!model)return
  draft.value=copy(model)
  status.value=saved?t('已载入本地草稿，未更改项目文件。','Saved draft loaded. Project files are unchanged.'):''
  evidence.value=saved&&doc.savedEvidence?copy(doc.savedEvidence):undefined
  evidenceStale.value=saved&&!!doc.evidenceUnavailable
  current.value=evidence.value?.pageId??pageId.value
  pageSearch.value=''
}
const cited=computed(()=>{
  const trace=evidence.value
  if(!trace || !changed.value || loadedRevision.value!==workspace.value?.revision ||
     loadedAssets.value!==assetRevision.value || !draft.value?.pages.some(item=>item.id===trace.pageId))return
  return resolveSources(trace)
})
function acceptProposal(value:{revision:string;pageId:string;evidence:DraftEvidence;page?:Page;rows?:Row[]}) {
  if(value.pageId!==value.evidence.pageId)return
  const doc=project.value
  if(!doc || doc.readOnly || doc.revision!==value.revision || busy.value || changed.value ||
    !draft.value || !page.value || workspace.value?.revision!==loadedRevision.value || loadedAssets.value!==assetRevision.value)return
  if(value.page) {
    if(value.page.id!==value.pageId || draft.value.pages.some(p=>p.id===value.pageId))return
    draft.value.pages.push(copy(value.page))
    current.value=value.pageId
    status.value=t('新页已加入本地草稿。审阅差异后仍需绑定业务视图和路由。','Added to the draft only. Review the diff, then bind the view and route.')
  } else {
    if(!value.rows || page.value.id!==value.pageId)return
    const before=page.value.regions.main??[]
    const keys=(rows:Row[])=>rows.map(row=>JSON.stringify(row)).sort()
    if(JSON.stringify(keys(before))!==JSON.stringify(keys(value.rows)))return
    page.value.regions.main=copy(value.rows)
    status.value=t('已在草稿中调整区块顺序，请审阅差异。','Section order changed in the draft. Review changes before saving.')
  }
  evidence.value=copy(value.evidence)
  evidenceStale.value=false
}
async function inspect(undo=false) {
  if (!project.value || !draft.value) throw Error(t('没有活动草稿','No draft'))
  return await call('studio preview',{base:project.value.revision,...(undo ? {undo:true} : {draft:draft.value})}) as Review
}
async function show(undo:boolean) {
  const opener=document.activeElement
  const result = await run(()=>inspect(undo))
  if (!result) return
  if (!result.changes.length) {status.value = t('没有差异','No changes');return}
  // Re-enable the trigger before opening so Escape restores keyboard focus.
  await nextTick()
  if (opener instanceof HTMLElement) opener.focus({preventScroll:true})
  await dialog.value?.show(result,opener)
}
const undo = () => canUndo.value && show(true)
const sync = () => canSync.value && show(false)
defineExpose({undo,sync,canSync,canUndo,syncReason,syncLabel,revealGuide})
function apply(proof:Review & {pageId?:string},opener?:HTMLElement) {
  if (project.value?.readOnly) return
  const live=proof.kind==='apply' && !!link.value
  return run(async () => {
    try {
      const result = await call(proof.kind==='undo' ? 'studio undo':'studio apply',{
        base:proof.base, review:proof.review,approved:true,
        ...(proof.kind==='apply' ? {draft:draft.value} : {}),
      }) as {scope?:string; pageId?:string}
      await readStatus()
      await load()
      if(result?.scope==='page' && result.pageId && result.pageId===proof.pageId) {
        status.value=(proof.kind==='undo'?t('仅撤回当前页：','Restored one page: '):t('仅同步当前页：','Saved one page: '))+result.pageId
      } else {
        status.value = proof.kind === 'undo' ? t('已撤回并重新编译。','Restored and recompiled.') : t('已同步并重新编译。','Saved and recompiled.')
      }
      if(live)status.value+=t(' Vite 会热更新已同步的文件。在「本机实景」中重新连接即可核对版本。',' Vite will hot-reload synced files. Reconnect in Live preview to verify the revision.')
    } finally {
      dialog.value?.close()
    }
  },opener)
}
function save(kind:'draft'|'recipe') {
  const active = project.value
  const model = draft.value
  if (!active || active.readOnly || !model) return
  return run(async () => {
    const base = active.revision
    if (kind !== 'draft' && !/^[a-z][a-z0-9-]{0,47}$/.test(localName.value)) {
      throw Error(t('请先填写本地名称，用小写字母、数字和连字符。','Enter a local name using lowercase letters, numbers and hyphens.'))
    }
    const id = 'local-' + localName.value
    const trace=kind==='draft' && cited.value && evidence.value ? copy(evidence.value) : undefined
    const submitted = copy(model)
    const body = {draft:submitted,...(kind==='recipe' ? {id} : {}),...(trace?{evidence:trace}:{})}
    await call('studio save',{base,kind,...body})
    if (kind==='draft') {
      active.saved = submitted
      active.savedEvidence=trace
      active.evidenceUnavailable=false
    }
    if (kind==='recipe') active.library = (await call('studio read',{}) as DocumentState).library
    status.value = t('已在本机保存，未同步到项目。','Saved locally. The project is unchanged.')
  })
}
async function exportTokens() {
  if (!validSeeds.value) return
  const {tokens} = await inspect()
  download(tokens)
  status.value = t('已请求导出，不修改生成目录。','Export requested. No generated files changed.')
}
</script>

<template>
  <section class="studio" :aria-busy="busy">
    <div class="studio-top">
      <WorkbenchModeBar :truncated="truncated" :open-notes="pageId===current ? undefined : 0">
        <template v-if="project">
          <UiBadge :tone="changed?'brand':'neutral'">{{ changed ? t('草稿未同步','Unsynced draft') : t('已读取','Loaded') }}</UiBadge>
          <UiToolbar :label="t('草稿操作','Draft actions')">
            <UiButton variant="secondary" v-if="changed" :disabled="busy" @click="restoreDraft(false)">{{ t('放弃草稿修改','Discard edits') }}</UiButton>
            <UiButton variant="secondary" :disabled="busy || project.readOnly" @click="save('draft')">{{ t('保存草稿','Save draft') }}</UiButton>
            <UiButton v-if="!project.readOnly" variant="secondary" :disabled="!canUndo" @click="undo">{{ t('预览撤回','Review undo') }} · {{ project.undoDepth }}/10</UiButton>
            <UiButton v-if="!project.readOnly" aria-describedby="sync-reason" :disabled="!canSync" @click="sync">{{ t('审阅差异','Review changes') }}</UiButton>
          </UiToolbar>
        </template>
      </WorkbenchModeBar>
      <p role="status" aria-live="polite" v-show="busy || status">{{ busy ? t('正在处理…','Working…') : status }}</p>
      <div v-if="failure" role="alert" class="studio-line">
        <span>{{ failure }}</span>
        <button type="button" :disabled="busy" @click="run(load)">{{ t('重新读取并放弃草稿','Reload and discard edits') }}</button>
      </div>
      <div ref="guide" tabindex="-1" class="sync-guide">
        <strong id="sync-reason" data-sync-reason>{{syncReason}}</strong>
        <details v-if="draft && !project?.readOnly">
          <summary>{{t('如何同步','How to sync')}}</summary>
          <p>{{t('「保存草稿」只存本机。「审阅差异」和宽屏顶栏的「同步布局」都会先打开变更对照。点「确认同步」并在系统窗口批准后，才会写入项目。','Save draft keeps a local copy. Review changes and Sync layout in the wide-screen top bar both open a comparison. To write to the project, select Confirm sync and approve the system prompt.')}}</p>
        </details>
      </div>

      <p v-if="project?.historyConflict">{{ t('项目已被外部修改，不能直接撤回。','External edits prevent undo.') }}</p>
    </div>
    <div ref="area" class="work-area" v-if="project && draft && page">
      <StudioLayout>
        <template #tree>
          <PageOutline v-model:current="current" v-model:search="pageSearch" :page="page" :pages="draft.pages"
            :project="project" :active="active" :counts="counts" @select="stage?.select($event)">
            <StudioTree v-model:current="current" v-model:search="pageSearch" :project="project" :draft="draft"
              :page="page" :busy="busy" :imported="imported" @plan="inspector?.propose(true)" @refresh="run(refreshBindings)" @restore="loadSavedDraft" @status="status=$event"/>
          </PageOutline>
        </template>
        <template #stage>
          <StudioStage ref="stage" :active="active" :project="project" :draft="draft" :page="page" :colors="colors" :canvas-theme="canvasTheme"
            @navigate="current=$event;pageSearch=''" @select="inspector?.select($event)" @proposal="inspector?.propose(false)"/>
        </template>
        <template #properties>
          <StudioInspector ref="inspector" v-model:active="active" @status="status=$event" v-model:name="localName" :project="project" :draft="draft" :page="page" :busy="busy"
            v-model:theme="theme" v-model:seeds="seeds" :valid-seeds="validSeeds" :swatches="swatches"
            @save="save('recipe')" @export-tokens="run(exportTokens)">
            <PaletteSynthesizer :project="project" :draft="draft" :call="call" :run="run" :busy="busy"
              @requested="nextTick(()=>inspector?.openTheme())" @saved="status=t('配色已选入草稿，审阅差异后即可同步。','Palette added to draft. Review changes to sync.')"/>
            <template #proposal>
              <DraftSources :cited="cited" :page-id="page.id" :evidence-stale="evidenceStale"/>
              <ProposalPanel :key="page.id" :plan="plan" :page="page" :base="project.revision"
                :blocked="busy || changed || !!project.readOnly || !workspace?.pages.some(p=>p.id===page?.id)
                  || loadedAssets!==assetRevision || loadedRevision!==workspace?.revision" @requested="nextTick(()=>inspector?.propose(false))" @accept="acceptProposal"/>
            </template>
          </StudioInspector>
        </template>
      </StudioLayout>
    </div>
    <ReplaceDraft ref="replaceDraftDialog" :project="project" :busy="busy" @replace="restoreDraft(true)"/>
    <StudioReview ref="dialog" :project-name="project?.projectName" :draft="draft" :busy="busy" :cited="cited" @apply="apply" @locate="locate"/>
  </section>
</template>

<style scoped>
.sync-guide {font-size:.85rem;line-height:1.55;display:flex;flex-wrap:wrap;gap:.25rem 1rem;scroll-margin-top:4rem;margin-block-end:.65rem}
.sync-guide summary {color:var(--ui-brand)}
</style>
