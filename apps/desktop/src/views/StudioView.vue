<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, provide, ref, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import StudioLayout from '../ui-gen/studio.layout.vue'
import BindingStatus from '../components/BindingStatus.vue'
import { dark, lang, expert, t } from '../preferences'
import { project as workspace, dirty, writing, pageId, readStatus, statusBusy, statusUnavailable, context } from '../host'
import { studioLanguage } from '../workbench/language'
import LayoutEditor from '../workbench/LayoutEditor.vue'
import ProposalPanel from '../workbench/ProposalPanel.vue'
import Rehearsal from '../workbench/Rehearsal.vue'
import { type StudioBridge, studio } from '../workbench/bridge'
import { assetRevision, insertion, iconId } from '../assetBridge'
import { slots, addRecipe, copy, contrast, type DocumentState, type Draft, type Review, type Page, type Row } from '../workbench/model'
import type { DraftEvidence } from '../workbench/model'
import { byId, sources } from '../components/references'
import '../workbench/main.css'

const props = defineProps<{bridge?:StudioBridge}>()
provide(studioLanguage,lang)
const project = ref<DocumentState>()
const draft = ref<Draft>()
const current = ref(pageId.value)
let loadedRevision = ''
let loadedAssets = -1
const page = computed(() => draft.value?.pages.find(p => p.id===current.value) ?? draft.value?.pages[0])
const busy = ref(false)
const status = ref('')
const failure = ref('')
type CheckedReview=Review & {scope?:'page'|'project';pageId?:string;blockingPending?:string[]}
const review = ref<CheckedReview>()
const dialog = ref<HTMLDialogElement>()
const query = ref('')
const recipe = ref('')
const localName = ref('')
const theme = ref<'host'|'light'|'dark'>('host')
const canvasTheme = computed(() => theme.value==='host' ? (dark.value ? 'dark' : 'light') : theme.value)
const seeds = ref('')

const changed = computed(() => JSON.stringify(project.value?.draft) !== JSON.stringify(draft.value))
const selected = computed(() => project.value?.library.palettes.find(x => x.id === draft.value?.palette))
const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  return project.value?.library.recipes.filter(item => [item.id,item.title.zh,item.title.en,...item.tags]
    .some(text => text.toLowerCase().includes(q))) ?? []
})
// A filtered-out choice is no longer eligible, even after clearing the filter.
watch(results,items=>{
  if(!items.some(item=>item.id===recipe.value)) recipe.value=''
},{flush:'sync'})
const chosenRecipe=computed(()=>results.value.find(item=>item.id===recipe.value))
const recipeProblem=computed(()=>{
  if(!results.value.length)return t('没有匹配的配方，请修改搜索词。','No recipes match. Try another search.')
  const item=chosenRecipe.value, model=draft.value
  if(!item || !model)return t('请选择要添加的配方。','Choose a recipe to add.')
  if(project.value?.readOnly || workspace.value?.readOnly)return t('项目只读，不能添加页面。','Read-only project. Pages cannot be added.')
  if(!item.pages.length)return t('该配方没有页面。','This recipe has no pages.')
  const total=model.pages.length+item.pages.length
  if(total>100)return t('添加后共 '+total+' 页，超过 100 页上限。请改选较小的配方。',
    'This would bring the total to '+total+' pages. Choose a smaller recipe to stay within 100.')
  const available=new Set(project.value?.library.components.map(c=>c.id))
  for(const p of item.pages){
    const missing=[...slots(p),...p.overlays].find(block=>block.component && !available.has(block.component))
    if(missing)return t('当前项目缺少组件 '+missing.component+'，请先补齐或选择其他配方。',
      'Missing component: '+missing.component+'. Provide it first or choose another recipe.')
  }
  return ''
})
const seedKeys = ['brand','success','warning','info']
const seedValues = computed(() => seeds.value.trim().split(/[ ,，]+/).filter(Boolean))
const validSeeds = computed(() => seedValues.value.length<=4 && seedValues.value.every(color => /^#[a-f0-9]{6}$/i.test(color)))
function modeColors(mode:'light'|'dark') {
  const values:Record<string,string> = {...selected.value?.modes[mode]}
  if (expert.value && validSeeds.value) seedValues.value.forEach((value,i) => {values[seedKeys[i]!] = value})
  return Object.fromEntries(Object.entries(values).filter(([key,color]) =>
    /^[a-z-]+$/.test(key) && /^#[a-f0-9]{6}$/i.test(color)).map(([key,value])=>['--ui-'+key,value]))
}
const colors = computed(() => modeColors(canvasTheme.value))
function ratio(mode:'light'|'dark') {
  const c = modeColors(mode)
  return contrast(c['--ui-brand']!, c['--ui-bg-surface']!)
}
const call:StudioBridge = (op,data) => (props.bridge ?? studio)(op,data)
async function run(action:()=>Promise<void>, returnOnCancel?:HTMLElement) {
  if (busy.value) return
  let cancelled=false
  busy.value = true
  failure.value = ''
  status.value = ''
  try { await action() }
  catch (error) {
    const code = error instanceof Error ? error.message : String(error)
    if (code==='operation cancelled') {
      cancelled=true
      status.value=returnOnCancel && changed.value
        ? t('已取消，项目未修改。当前草稿仍保留，要同步请重新审阅差异。','Cancelled. Project unchanged. Your draft is still here. Review changes again to sync.')
        : t('已取消，项目未修改。','Cancelled. Project unchanged.')
      return
    }
    const reasons:Record<string,string> = {
      PENDING_BINDINGS:t('现有页面仍需绑定布局。请在项目工作区复制绑定要求。','Bind existing views first. Copy instructions in Workspace.'),
      STALE_REVISION:t('项目已改变，请重新读取并审阅差异。','The project changed. Reload and review the changes.'),
      PARSE_ERROR:t('无法解析页面，请检查 Vue 文件语法。','Cannot parse this page. Check the Vue syntax.'),
      TARGET_ERROR:t('无法读取页面布局，请检查 Vue 语法和生成文件。','Could not read the layout. Check Vue syntax and generated files.'),
      CONFLICT:t('检测到冲突，请核对项目文件。','Conflict detected. Check project files.'),
      DEPENDENCY:t('编译依赖不可用，请确认本机工具已就绪。','Compiler dependencies unavailable. Check your local tools.'),
    }
    failure.value = reasons[code] ?? code
  }
  finally {
    busy.value = false
    if (cancelled && returnOnCancel) {
      // The review action was disabled during the native prompt.
      await nextTick()
      if (returnOnCancel.isConnected && returnOnCancel.getClientRects().length) returnOnCancel.focus()
    }
  }
}
function consumeIcon() {
  const item = insertion.value
  if (!item) return
  insertion.value = undefined
  const entry = draft.value?.pages.find(p => p.id===item.page)
  const block = entry && slots(entry).find(b => b.id===item.slot)
  if (!block || !iconId.test(item.icon) || item.projectId!==workspace.value?.id ||
      item.revision!==workspace.value.revision || item.revision!==loadedRevision ||
      item.page!==pageId.value || project.value?.readOnly || assetRevision.value!==loadedAssets) {
    failure.value=t('目标区块或项目已改变，请返回图标库重新选择。','The section or project changed. Select the target again in the design library.')
    return
  }
  current.value=item.page
  failure.value=''
  if (block.icon===item.icon) {
    status.value=t('此区块已使用该图标。','This section already uses this icon.')
    return
  }
  block.icon=item.icon
  status.value=item.icon+' → '+item.slot+' · '+t('已插入草稿，请审阅差异。','Inserted in draft. Review changes to sync.')
}
async function load() {
  const doc = await call('studio read',{}) as DocumentState
  loadedRevision = workspace.value?.revision ?? ''
  project.value = doc
  evidence.value=undefined
  evidenceStale.value=false
  draft.value = copy(doc.draft)
  if (!doc.draft.pages.some(p => p.id === current.value)) current.value = doc.draft.pages[0]!.id
  recipe.value = ''
  review.value = undefined
  loadedAssets = assetRevision.value
  consumeIcon()
}
onMounted(() => run(load))
watch(draft, () => {review.value=undefined}, {deep:true})
watch(changed, value => {
  dirty.value = value
  if(!value) { evidence.value=undefined; evidenceStale.value=false }
})
watch(busy, value => { writing.value = value }, {flush:'sync'})
watch(current, id => { if (workspace.value?.pages.some(p => p.id === id)) pageId.value = id })
onActivated(() => {
  if (busy.value || !draft.value) return
  if (draft.value.pages.some(p => p.id === pageId.value)) {
    current.value=pageId.value
    if(!listed.value.some(p=>p.id===current.value))pageSearch.value=''
  }
  if (!changed.value && (loadedRevision !== workspace.value?.revision || loadedAssets!==assetRevision.value)) void run(load)
  else consumeIcon()
})
const pending = computed(() => workspace.value?.bindingPending?.length ?? 0)
const guide=ref<HTMLElement>()
const pageSearch=ref('')
const siteSearch=ref<HTMLInputElement>()
const records=computed(()=>new Map(workspace.value?.pages.map(item=>[item.id,item])))
const pageRecord=computed(()=>records.value.get(current.value))
const pageView=computed(()=>pageRecord.value?.view || (context.value?.page===current.value ? context.value.view : ''))
const listed=computed(()=>{
  const q=pageSearch.value.toLowerCase().trim().replaceAll('\\','/')
  return draft.value?.pages.filter(item=>[item.title,item.id,records.value.get(item.id)?.view]
    .join(' ').toLowerCase().includes(q)) ?? []
})
const matchedPage=computed({
  get:()=>listed.value.some(item=>item.id===current.value)?current.value:'',
  set:(id:string)=>{ if(listed.value.some(item=>item.id===id)) current.value=id },
})
function chooseMatch(e:KeyboardEvent) {
  if (!e.isComposing && listed.value.length===1) current.value=listed.value[0]!.id
}
function revealGuide() {
  guide.value?.focus({preventScroll:true})
  guide.value?.scrollIntoView({block:'center'})
}
function locate(view:string) {
  const item=workspace.value?.pages.find(p=>p.view===view)
  if(!item || !draft.value?.pages.some(p=>p.id===item.id))return
  dialog.value?.close()
  review.value=undefined
  pageSearch.value=''
  current.value=item.id
  void nextTick(revealGuide)
}
const thisPending=computed(()=>!!pageView.value && !!workspace.value?.bindingPending?.includes(pageView.value))
const imported=computed(()=>workspace.value?.bindingStatus==='unverified' || !!pending.value)
const copyResult=ref<'copied'|'manual'>()
const bindingRequest=computed(()=>{
  if (!pageRecord.value || !pageView.value || !thisPending.value) return ''
  const id=current.value
  return [
    t('请从当前受管项目根目录运行，只核对此页的 UI-Manager 布局绑定。','Run from the managed project root. Check the UI-Manager layout binding only for this page.'),
    id+' · '+pageView.value,
    'ui-manager context --page '+id+' --json',
    t('先检查实际路由、已有插槽和本地修改。生成或改动前先说明范围并请求确认。','Verify the router, existing slots and local edits first. Explain scope and request approval before generating or editing.'),
    'ui-manager binding status --page '+id+' --workspace-dir . --json',
    t('仅在确实缺失时，将现有内容接入命名插槽 content，保留业务逻辑，不手改生成文件：','Only if missing, bind existing content to the named content slot. Preserve business logic. Do not hand-edit generated files: ')+'src/ui-gen/'+id+'.layout.vue',
    'ui-manager check --page '+id+' --json',
    t('复核本页绑定，另报项目级问题和未验证的运行效果。仅在我另行批准后执行 ui-manager build --json 更新构建记录。不要提交。','Recheck this page. Report project issues and untested runtime behavior separately. Run ui-manager build --json only after separate approval to update the build record. Do not commit.'),
  ].join('\n')
})
watch(bindingRequest,()=>{copyResult.value=undefined})
async function copyBinding(){
  const value=bindingRequest.value
  if(!value) return
  try {await navigator.clipboard.writeText(value); if(bindingRequest.value===value)copyResult.value='copied'}
  catch {if(bindingRequest.value===value)copyResult.value='manual'}
}
async function refreshBindings(){
  await readStatus()
  if(statusUnavailable.value)throw Error(t('暂时无法刷新绑定信息。','Could not refresh binding status.'))
  if(loadedRevision!==workspace.value?.revision) {
    if(changed.value)throw Error('STALE_REVISION')
    await load()
  }
  status.value=t('已更新项目摘要，实际写入前仍会核验绑定。','Project summary refreshed. Bindings will be checked again before writing.')
}
const syncReason=computed(()=>{
  if (busy.value) return t('正在处理，请稍候。','Working. Please wait.')
  if (project.value?.readOnly || workspace.value?.readOnly) return t('项目只读，无法同步。','This project is read-only.')
  if (!draft.value) return t('尚未读到草稿，请先重新读取。','Reload the draft before syncing.')
  if (!changed.value && imported.value && page.value && slots(page.value).length===1)
    return t('还没有布局改动。单区块无法排序。可在工作区批量核对绑定。单页同步需完整生成基线和真实绑定；项目密度需全部导入页绑定。','No layout edits yet. A single section cannot be reordered. Check page bindings in Workspace. Single-page sync needs a clean generated baseline and a bound view. Density requires all imported views to be bound.')
  if (!changed.value && page.value && slots(page.value).length===1)
    return t('还没有布局改动。单区块无法排序；可调整项目密度后审阅。切换预览外观不会修改项目。','No layout edits yet. A single section cannot be reordered. Try project density, then review. Preview appearance is not saved.')
  if (!changed.value && imported.value)
    return t('还没有布局改动。可调整同页区块顺序。单页同步需完整生成基线和真实绑定；全局改动需全部导入页绑定。','No layout edits yet. Try rearranging sections on the same page. Single-page sync needs a clean baseline and a bound view. Global edits require all imported views to be bound.')
  if (!changed.value) return t('还没有布局改动。可调整项目密度或移动已有区块；切换预览外观不算修改。','No layout edits yet. Change project density or move a section. Preview appearance does not change the draft.')
  return t('有未同步改动。先审阅差异，确认后才会写入。','Unsynced edits. Review changes before confirming a write.')
})
const syncLabel=computed(()=>busy.value?t('处理中','Working'):!draft.value?t('未读取','Not loaded'):project.value?.readOnly?t('只读','Read-only'):!changed.value?t('暂无改动','No edits'):t('待审阅','Review needed'))

// Keep the user's selected sources beside (not inside) the editable layout.
// A local save can restore the selection. Preview, sync and recipes never carry it.
const evidence=ref<DraftEvidence>()
const evidenceCopy=ref<'ok'|'manual'>()
const evidenceStale=ref(false)
const replaceDraftDialog = ref<HTMLDialogElement>()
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
function confirmReplacement() {
  if (!replaceDraftDialog.value?.open || busy.value || !project.value?.saved) return
  replaceDraftDialog.value.close()
  restoreDraft(true)
}
watch([project,busy,()=>workspace.value?.id,()=>workspace.value?.revision],()=>{
  replaceDraftDialog.value?.close()
},{flush:'sync'})
onDeactivated(()=>replaceDraftDialog.value?.close())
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
  if(!trace || !changed.value || loadedRevision!==workspace.value?.revision ||
     loadedAssets!==assetRevision.value || !draft.value?.pages.some(item=>item.id===trace.pageId))return
  const rows=[]
  for(const citation of [...trace.basis,...trace.related]){
    const ref=byId.get(citation.id)
    const source=ref && sources.get(ref.sourceId)
    if(!ref || !source || source.ref!==citation.ref)return
    rows.push({ref,source})
  }
  if(rows[0]?.ref.kind!=='scenario')return
  const layout=trace.layoutId ? rows.find(item=>item.ref.kind==='layout' && item.ref.id===trace.layoutId)?.ref : undefined
  if(trace.layoutId && !layout)return
  return {pageId:trace.pageId, title:rows[0].ref.title[lang.value], rows, layout}
})
const draftHandoff=computed(()=>{
  const trace=cited.value
  if(!trace || trace.pageId!==page.value?.id)return ''
  const lines=[
    t('我已选定以下设计方向。请对照页面现状指出取舍、冲突和待确认项，不要改文件。',
      'I chose this direction. Review fit, conflicts and open questions against the page. Do not edit files.'),
    t('以下是起始依据，不是已实施的效果。请勿推断业务内容。','Starting references only, not implemented effects. Do not infer business content.'),
  ]
  if(trace.layout){
    lines.push(t('选用的结构依据：','Selected structure: ')+trace.layout.id,
      trace.layout.sections?.map(part=>part[lang.value]).join(' → ')??'',
      trace.layout.geometry
        ? t('按本项目栅格适配：趋势单列、指标两两分行、动态独占一行。没有跨行或上游组件。','Adaptation: full-width trend, paired metrics and a full-width activity row. No row spans or upstream components.')
        : t('只采用区块顺序，每行一个命名槽。不提供业务组件。','Section order only, one named slot per row. No business components.'))
  }
  for(const {ref,source} of trace.rows){
    lines.push(ref.id+' · '+ref.title[lang.value]+' · '+source.name+' @ '+source.ref,
      ref.recommendation[lang.value],t('避免：','Avoid: ')+ref.counterexample[lang.value])
  }
  return lines.join('\n')
})
watch(draftHandoff,()=>{evidenceCopy.value=undefined})
async function copyEvidence(){
  const text=draftHandoff.value
  if(!text)return
  try{await navigator.clipboard.writeText(text); if(text===draftHandoff.value)evidenceCopy.value='ok'}
  catch{if(text===draftHandoff.value)evidenceCopy.value='manual'}
}
function acceptProposal(value:{revision:string;pageId:string;evidence:DraftEvidence;page?:Page;rows?:Row[]}) {
  if(value.pageId!==value.evidence.pageId)return
  const doc=project.value
  if(!doc || doc.readOnly || doc.revision!==value.revision || busy.value || changed.value ||
    !draft.value || !page.value || workspace.value?.revision!==loadedRevision || loadedAssets!==assetRevision.value)return
  if(value.page) {
    if(value.page.id!==value.pageId || draft.value.pages.some(p=>p.id===value.pageId))return
    draft.value.pages.push(copy(value.page))
    current.value=value.pageId
    status.value=t('新页已加入本地草稿。审阅差异后仍需绑定业务视图和路由。','Added to the draft only. Review the diff, then bind the view and route.')
  } else if(value.rows && page.value.id===value.pageId) {
    const before=page.value.regions.main??[]
    const keys=(rows:Row[])=>rows.map(row=>JSON.stringify(row)).sort()
    if(JSON.stringify(keys(before))!==JSON.stringify(keys(value.rows)))return
    page.value.regions.main=copy(value.rows)
    status.value=t('已在草稿中调整区块顺序，请审阅差异。','Section order changed in the draft. Review changes before saving.')
  } else return
  evidence.value=copy(value.evidence)
  evidenceStale.value=false
}
function add() {
  const item = chosenRecipe.value
  if (!busy.value && !recipeProblem.value && item && draft.value) {
    pageSearch.value=''
    current.value = addRecipe(draft.value,item.pages) ?? current.value
    recipe.value=''
    status.value = t('已添加到草稿，视图绑定需另行完成。','Draft pages added. View bindings are still required.')
  }
}
async function inspect(undo=false) {
  if (!project.value || !draft.value) throw Error(t('没有活动草稿','No draft'))
  return await call('studio preview',{base:project.value.revision,...(undo ? {undo:true} : {draft:draft.value})}) as Review
}
let reviewOpener:HTMLElement|undefined
function show(undo:boolean) {
  const opener=document.activeElement
  return run(async () => {
    const result = await inspect(undo)
    if (!result.changes.length) {status.value = t('没有差异','No changes');return}
    review.value = result
    reviewOpener=opener instanceof HTMLElement ? opener : undefined
    await nextTick()
    dialog.value?.showModal()
    if(dialog.value)dialog.value.scrollTop=0
  })
}
const blocked = computed(() => review.value?.blockingPending ?? review.value?.pending.filter(path => workspace.value?.bindingPending?.includes(path)) ?? [])
function changeSummary(value:unknown) {
  if (value == null) return t('未设置','Not set')
  if (typeof value !== 'object') return String(value)
  const item = value as Draft['pages'][number]
  if (!item.regions) return JSON.stringify(item)
  const rows = Object.values(item.regions).flatMap(group => group.map(row =>
    row.blocks.map(block => block.icon ? block.id+' ['+block.icon+']' : block.id).join(' + ')))
  return [item.title,rows.join(' → ')].filter(Boolean).join(' · ')
}
const canSync = computed(() => !!draft.value && changed.value && !busy.value && !project.value?.readOnly)
const canUndo = computed(() => !!project.value?.undoDepth && !busy.value && !changed.value && !project.value?.readOnly)
const undo = () => canUndo.value && show(true)
const sync = () => canSync.value && show(false)
defineExpose({undo,sync,canSync,canUndo,syncReason,syncLabel,revealGuide})
function apply() {
  const proof = review.value
  if (!proof || project.value?.readOnly || blocked.value.length) return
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
    } finally {
      review.value = undefined
      reviewOpener=undefined
      dialog.value?.close()
    }
  },reviewOpener)
}
function save(kind:'draft'|'recipe') {
  if (project.value?.readOnly) return
  return run(async () => {
    const base = project.value!.revision
    if (kind !== 'draft' && !/^[a-z][a-z0-9-]{0,47}$/.test(localName.value)) {
      throw Error(t('请先填写本地名称，用小写字母、数字和连字符。','Enter a local name using lowercase letters, numbers and hyphens.'))
    }
    const id = 'local-' + localName.value
    const trace=kind==='draft' && cited.value && evidence.value ? copy(evidence.value) : undefined
    const body = {draft:draft.value,...(kind==='recipe' ? {id} : {}),...(trace?{evidence:trace}:{})}
    await call('studio save',{base,kind,...body})
    if (kind==='draft') {
      project.value!.saved = copy(draft.value!)
      project.value!.savedEvidence=trace
      project.value!.evidenceUnavailable=false
    }
    if (kind==='recipe') project.value!.library = (await call('studio read',{}) as DocumentState).library
    status.value = t('已在本机保存，未同步到项目。','Saved locally. The project is unchanged.')
  })
}
async function exportTokens() {
  if (!validSeeds.value) return
  const {tokens} = await inspect()
  const overrides = seedValues.value.map((color,index) => '  --ui-'+seedKeys[index]+': '+color+';')
  const text = tokens + (overrides.length ? '\n:root, :root[data-theme="dark"] {\n'+overrides.join('\n')+'\n}\n' : '')
  const link = document.createElement('a')
  link.download = 'tokens.css'
  link.href = URL.createObjectURL(new Blob([text],{type:'text/css'}))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  status.value = t('已请求导出，不修改生成目录。','Export requested. No generated files changed.')
}
const pageCommand = computed(() => {
    const id = page.value?.id
    if (!expert.value || !id || !workspace.value?.pages.some(p => p.id===id)) return ''
    return [
      t('有终端时，使用 UI-Manager CLI + Skill，从项目根目录读取当前页：','With a terminal, use UI-Manager CLI + Skill to read the current page from the project root:'),
      'ui-manager context --page ' + id + ' --json',
      t('仅在没有终端时，改用本项目的 MCP stdio 调用 context。workspaceDir 为项目根目录绝对路径，pageId 为 ', 'Only without a terminal, use context via this project’s MCP stdio instead. Set workspaceDir to the absolute project root and pageId to ') + id,
    ].join('\n')
})
const commandFeedback = ref<'copied'|'manual'>()
const manualCommand = ref<HTMLTextAreaElement>()
let copyToken = 0
function clearCommand() {
  copyToken++
  commandFeedback.value = undefined
}
watch([pageCommand, () => workspace.value?.id, () => workspace.value?.revision], clearCommand, {flush:'sync'})
onDeactivated(clearCommand)
onBeforeUnmount(clearCommand)
async function handoff(event:MouseEvent) {
  const value = pageCommand.value
  if (!value || busy.value) return
  const opener = event.currentTarget
  const token = ++copyToken
  commandFeedback.value = undefined
  try {
    await navigator.clipboard.writeText(value)
    if (token===copyToken) commandFeedback.value = 'copied'
  } catch {
    if (token!==copyToken) return
    commandFeedback.value = 'manual'
    await nextTick()
    if (token===copyToken && document.activeElement===opener) {
      manualCommand.value?.focus()
      manualCommand.value?.select()
    }
  }
}
</script>

<template>
  <section class="studio" :aria-busy="busy">
    <div class="studio-line">
      <h1>{{ t('页面编排','Page studio') }}</h1>
      <template v-if="project">
        <code>{{ project.projectName }}</code>
        <small>{{ changed ? t('草稿未同步','Unsynced draft') : t('已读取','Loaded') }}</small>
        <button type="button" v-if="changed" :disabled="busy" @click="restoreDraft(false)">{{ t('放弃草稿修改','Discard edits') }}</button>
        <UiButton variant="secondary" :disabled="busy || project.readOnly" @click="save('draft')">{{ t('保存草稿','Save draft') }}</UiButton>
        <UiButton v-if="!project.readOnly" variant="secondary" :disabled="!canUndo" @click="undo">{{ t('预览撤回','Review undo') }} · {{ project.undoDepth }}/10</UiButton>
        <UiButton v-if="!project.readOnly" aria-describedby="sync-reason" :disabled="!canSync" @click="sync">{{ t('审阅差异','Review changes') }}</UiButton>
      </template>
    </div>
    <p role="status" aria-live="polite" v-show="busy || status">{{ busy ? t('正在处理…','Working…') : status }}</p>
    <div v-if="failure" role="alert" class="studio-line">
      <span>{{ failure }}</span>
      <button type="button" :disabled="busy" @click="run(load)">{{ t('重新读取并放弃草稿','Reload and discard edits') }}</button>
    </div>
    <div ref="guide" tabindex="-1" class="sync-guide">
      <strong id="sync-reason" data-sync-reason>{{syncReason}}</strong>
      <p v-if="draft">{{t('保存草稿只保存在本机；同步布局先打开差异，最后点「确认同步」并在系统窗口批准。','Save draft keeps a local copy. Sync layout opens a comparison. Confirm sync and approve the system prompt to write.')}}</p>
    </div>
    <p v-if="!busy && project && !changed && !failure && !imported" class="studio-next">
      <RouterLink to="/review">{{ t('预览已同步的页面结构','Preview synced page structure') }}</RouterLink>
      <span>{{ t('项目检查命令可从工作区的交接内容中复制。','Copy the check command from the Workspace handoff.') }}</span>
      <RouterLink to="/connect">{{t('返回工作区','Back to workspace')}}</RouterLink>
    </p>

    <p v-if="project?.historyConflict">{{ t('项目已被外部修改，不能直接撤回。','External edits prevent undo.') }}</p>
    <StudioLayout v-if="project && draft && page">
      <template #tree>
        <section class="studio-panel page-map">
          <div class="studio-line">
            <strong :title="project.shell">{{ t('站点地图','Site map') }}</strong>
            <template v-if="draft.pages.length>8">
              <small role="status" class="page-count">{{pageSearch.trim()
                ? t('匹配 '+listed.length+' 页',listed.length+(listed.length===1?' match':' matches'))
                : t('共 '+draft.pages.length+' 页',draft.pages.length+' pages')}}</small>
              <input type="search" ref="siteSearch" v-model="pageSearch" data-studio-filter @keydown.enter="chooseMatch"
                :aria-label="t('筛选站点页面','Filter site pages')" :placeholder="t('搜索页面、文件路径或 ID','Search pages, files or IDs')">
              <select v-if="listed.length" v-model="matchedPage" data-studio-pages :aria-label="t('选择页面','Choose a page')">
                <option v-if="!listed.some(item=>item.id===current)" disabled value="">{{t('请选择匹配页','Choose a match')}}</option>
                <option v-for="entry in listed" :key="entry.id" :value="entry.id">{{entry.title}} · {{records.get(entry.id)?.view || entry.id}}</option>
              </select>
              <span v-else>{{t('没有匹配页，当前编辑页未变。','No match. Your active page is unchanged.')}}</span>
              <button type="button" v-if="pageSearch" @click="pageSearch='';siteSearch?.focus()">{{t('清空筛选','Clear filter')}}</button>
            </template>
            <template v-else>
              <button v-for="entry in draft.pages" :key="entry.id" type="button"
                :aria-current="page.id===entry.id ? 'page':undefined" @click="current=entry.id">
                {{ entry.parentPageId ? '↳ ' : '' }}{{ entry.title }}{{draft.pages.some(p=>p.title===entry.title && p.id!==entry.id)?' · '+entry.id:''}}
              </button>
            </template>
            <button v-if="pageCommand" type="button" :disabled="busy" @click="handoff">{{ t('复制交接指令','Copy page command') }}</button>
          </div>
          <p v-if="commandFeedback==='copied'" role="status">{{ t('已复制页面交接指令。','Page command copied.') }}</p>
          <template v-if="commandFeedback==='manual'">
            <p role="status" id="command-hint">{{t('剪贴板不可用。请手动复制下方指令，草稿未改动。','Clipboard unavailable. Copy the command below manually. Your draft is unchanged.')}}</p>
            <textarea ref="manualCommand" data-page-handoff readonly rows="6" :value="pageCommand" spellcheck="false"
              :aria-label="t('页面交接指令','Page command')" aria-describedby="command-hint"></textarea>
          </template>
          <div class="studio-line">
            <template v-if="project.library.recipes.length">
              <input v-model="query" type="search" :aria-label="t('搜索配方','Search recipes')" :placeholder="t('搜索配方名称、标签或 ID','Search recipe, tag or ID')">
              <select v-model="recipe" :disabled="!results.length" aria-describedby="recipe-hint" :aria-label="t('选择配方','Select recipe')">
                <option disabled value="">{{ t('选择配方','Select recipe') }}</option>
                <option v-for="item in results" :key="item.id" :value="item.id">
                  {{ item.title[lang] }}{{ item.title[lang]===item.id ? '' : ' · '+item.id }} · {{ t(item.pages.length+' 页',item.pages.length===1?'1 page':item.pages.length+' pages') }}
                </option>
              </select>
              <button type="button" :disabled="!!recipeProblem || busy" aria-describedby="recipe-hint" @click="add">{{ t('从配方添加页面','Add recipe pages') }}</button>
            </template>
            <button v-if="project.saved" type="button" :disabled="busy" aria-haspopup="dialog" @click="loadSavedDraft">{{ t('载入本地草稿','Load local draft') }}</button>
          </div>
          <small v-if="project.library.recipes.length" id="recipe-hint" role="status" class="active-path">
            {{ recipeProblem || t('将向草稿追加 '+chosenRecipe?.pages.length+' 页，需另行绑定视图。','Adds '+chosenRecipe?.pages.length+' draft pages. View binding is separate.') }}
          </small>
          <p class="active-path" data-current-view>{{t('当前编辑','Editing')}} · <bdi>{{pageView || page.id}}</bdi></p>
          <section v-if="imported || pageRecord?.imported" class="binding-guide" data-binding-guide>
            <strong data-studio-pending>
              <template v-if="workspace?.bindingStatus==='pending'">{{t('构建记录：','Build record: ')}}{{pending}} {{t('页待核实，共','pending of')}} {{workspace.pages.length}} {{t('页','pages')}}</template>
              <template v-else-if="workspace?.bindingStatus==='confirmed'">{{t('上次读取的构建记录已核实全部导入页，仅代表构建时的静态检查。','The last build record confirms all imported pages. This reflects static checks at build time only.')}}</template>
              <template v-else>{{t('暂无匹配的构建记录，已保存的页面可单独核对源码。','No matching build record. Saved pages can be checked individually.')}}</template>
            </strong>
            <p v-if="thisPending">{{t('下方是结构占位，不是运行中的页面。content 表示现有页面内容的插槽，不会自动拆成业务区块。','This is a structure placeholder, not the running page. The content slot holds the existing view. It does not split business components automatically.')}}</p>
            <p v-else-if="workspace?.bindingStatus==='pending'">{{t('待处理列表中没有当前页。其他页面的状态仍可能影响整项目同步。','This page is not listed as pending. Other pages may affect project-wide changes.')}}</p>
            <BindingStatus v-if="pageRecord && pageView && workspace?.target==='vue3' && !workspace.readOnly" :id="pageRecord.id" :view="pageView"/>
            <p v-if="imported">{{t('需要调整绑定时，可让开发助手先给出差异。获准构建后刷新记录，再审阅布局差异并确认同步。','Ask the agent to show a diff before changing bindings. After an approved build, refresh the record, review layout changes and confirm sync.')}}</p>
            <div class="studio-line">
              <button type="button" v-if="bindingRequest" data-binding-copy @click="copyBinding">{{t('复制本页绑定说明','Copy binding instructions')}}</button>
              <RouterLink to="/connect">{{t('查看项目诊断','Workspace checks')}}</RouterLink>
              <button type="button" :disabled="busy || statusBusy" data-binding-refresh @click="run(refreshBindings)">{{t('刷新构建记录','Refresh build record')}}</button>
              <RouterLink v-if="pageRecord" to="/review">{{t('预览已保存结构','Preview saved structure')}}</RouterLink>
            </div>
            <p v-if="copyResult==='copied'" role="status">{{t('已复制，粘贴给开发助手即可。未发送或写入。','Copied. Paste into your coding assistant. Nothing sent or written.')}}</p>
            <pre v-if="copyResult==='manual'">{{bindingRequest}}</pre>
          </section>
          <p v-if="evidenceStale" role="status">{{ t('已载入布局。部分来源缺失或版本已变化，未沿用旧依据。','Layout loaded. Missing or changed sources were not reused.') }}</p>
          <details v-if="cited && draftHandoff" data-draft-evidence class="draft-basis">
            <summary>{{ t('本页草稿依据','Draft sources') }} · {{cited.title}} · {{cited.rows.length}}</summary>
            <p>{{t('保留选用时的依据，后续编辑可能与之不同。保存草稿会在本机保留这些引用，同步不会把它们写入项目。','These are starting references, not later edits. Saved locally with the draft, never synced to your project.')}}</p>
            <p v-if="cited.layout" data-draft-layout>{{t('选用的结构依据','Selected structure')}} · {{cited.layout.title[lang]}}</p>
            <details v-for="{ref:item,source} in cited.rows" :key="item.id">
              <summary>{{item.title[lang]}} · {{source.name}}</summary>
              <p>{{item.when[lang]}} · {{item.recommendation[lang]}}</p>
              <small>{{source.author}} · {{source.license}} · {{item.sourceKey}}</small>
              <code>{{item.url}}</code>
              <code v-if="item.palette">{{item.palette.url}}</code>
            </details>
            <h3>{{t('给 Agent 的交接预览','Preview agent handoff')}}</h3>
            <pre tabindex="0">{{draftHandoff}}</pre>
            <button type="button" data-copy-draft-evidence @click="copyEvidence">{{t('复制本页依据给 Agent','Copy draft references for agent')}}</button>
            <span v-if="evidenceCopy" role="status">{{evidenceCopy==='ok'?t('已复制，未发送。','Copied. Nothing sent.'):t('请手动复制以上内容。','Copy the preview manually.')}}</span>
          </details>
          <ProposalPanel :page="page" :base="project.revision" :blocked="busy || changed || !!project.readOnly || !workspace?.pages.some(p=>p.id===page?.id) || loadedAssets!==assetRevision || loadedRevision!==workspace?.revision" @accept="acceptProposal"/>
        </section>
      </template>
      <template #stage>
        <Rehearsal :key="page.id" :page="page" :draft="draft" :library="project.library" :colors="colors" :canvas-theme="canvasTheme" />
        <LayoutEditor :project="project" :draft="draft" :page="page" @status="status=$event"/>
      </template>
      <template #properties>
        <section class="studio-panel studio-properties">
          <h2>{{ t('主题工坊','Theme workshop') }}</h2>
          <label v-if="project.library.palettes.some(p=>p.id!=='runtime-neutral')">{{ t('配色','Palette') }}
            <select v-model="draft.palette"><option value="runtime-neutral">{{ t('无预设','No preset') }}</option><option v-for="p in project.library.palettes.filter(p=>p.id!=='runtime-neutral')" :key="p.id" :value="p.id">{{ p.title[lang] }}</option></select>
          </label>
          <label>{{ t('项目画布外观（仅预览）','Canvas appearance (preview only)') }}
            <select v-model="theme" data-canvas-mode>
              <option value="host">{{t('跟随工作台','Match workbench')}}</option>
              <option value="light">{{ t('浅色','Light') }}</option>
              <option value="dark">{{ t('深色','Dark') }}</option>
            </select>
          </label>
          <label>{{ t('字号','Type scale') }}<select v-model="draft.typography">
            <option>tool-compact</option><option>app-balanced</option><option>editorial-spacious</option>
          </select></label>
          <label>{{ t('密度','Density') }}<select v-model="draft.density">
            <option>compact</option><option>comfortable</option><option>spacious</option>
          </select></label>
          <label v-if="draft.transition!=='none'">{{ t('动效','Motion') }}<select v-model="draft.motion">
            <option>none</option><option>subtle</option><option>expressive</option>
          </select></label>
          <label>{{ t('主图标库','Icon library') }}
            <select v-model="draft.iconPack"><option v-for="icon in project.library.icons" :key="icon.id" :value="icon.id">{{ icon.id }}</option></select>
          </label>
          <label>{{ t('描边','Stroke') }} · {{ draft.stroke }}<input v-model.number="draft.stroke" type="range" min=".5" max="4" step=".25"></label>
          <details v-if="expert && selected && draft.palette!=='runtime-neutral'">
            <summary>{{ t('种子色与对比度','Seed colors and contrast') }}</summary>
            <label>{{ t('1–4 个十六进制色值，限预览与导出','1–4 hex colors, preview and export only') }}
              <input v-model.trim="seeds" :aria-invalid="!validSeeds" placeholder="#RRGGBB">
            </label>
            <p v-if="!validSeeds" role="alert">{{ t('用空格分隔六位色值。','Use space-separated six-digit hex colors.') }}</p>
            <p v-for="mode in (['light','dark'] as const)" :key="mode" :style="modeColors(mode)" class="studio-swatch">
              {{ mode }} · {{ page.title }} · {{ ratio(mode).toFixed(2) }}:1 · {{ ratio(mode)>=4.5 ? 'AA' : t('需调整','Adjust') }}
            </p>
          </details>
          <button v-if="expert" type="button" :disabled="busy || project.readOnly || !validSeeds" @click="run(exportTokens)">{{ t('导出 tokens.css','Export tokens.css') }}</button>
          <label>{{ t('本地预设名称','Local preset name') }}<input v-model.trim="localName" maxlength="48" placeholder="layout-v2"></label>
          <button type="button" :disabled="busy || project.readOnly" @click="save('recipe')">{{ t('另存为配方','Save as recipe') }}</button>
        </section>
      </template>
    </StudioLayout>
    <dialog v-if="project?.saved" ref="replaceDraftDialog" class="studio-dialog replace-draft" data-replace-draft
      aria-labelledby="replace-title" aria-describedby="replace-message">
      <h2 id="replace-title">{{t('用本地草稿替换当前编辑？','Load the saved draft instead?')}}</h2>
      <p id="replace-message">{{t('载入后，未保存的布局改动和设计选择将丢失。项目文件不会改变。','Loading the saved draft will discard unsaved layout edits and design choices. Project files will not change.')}}</p>
      <div class="studio-line">
        <button autofocus type="button" @click="replaceDraftDialog?.close()">{{t('继续编辑','Keep editing')}}</button>
        <UiButton :disabled="busy" @click="confirmReplacement">{{t('载入并替换','Replace with saved draft')}}</UiButton>
      </div>
    </dialog>
    <dialog ref="dialog" aria-labelledby="studio-confirm" class="studio-dialog" @cancel="review=undefined">
      <template v-if="review">
        <h2 id="studio-confirm">{{ review.kind==='undo' ? t('撤回到上一版','Restore previous revision') : t('同步布局到项目','Sync layout to project') }}</h2>
        <p>{{ project?.projectName }} · {{ review.changes.length }} {{ t('处更改',review.changes.length===1?'change':'changes') }} · {{ review.outputs.length }} {{ t('个生成文件',review.outputs.length===1?'generated file':'generated files') }}</p>
        <p v-if="expert">{{ t('当前修订','Current revision') }} · {{ review.base.slice(0,12) }}</p>
        <p v-if="review.kind==='apply' && cited" data-review-evidence>{{ t('草稿起始依据（不会同步）','Draft sources (not synced)') }} · {{cited.pageId}} · {{cited.title}} · {{cited.rows.map(row=>row.ref.id).join(', ')}}</p>
        <p v-if="review.lockChanged">{{ t('资产锁会一并更新。','The asset lock will also change.') }}</p>
        <p v-if="review.scope==='page'" data-page-sync>{{t('只同步已绑定页面：','Sync bound page only: ')}}{{review.pageId}} · {{t('其他页面仍需分别核对。','Other views still need separate verification.')}}</p>
        <div v-if="blocked.length" role="alert" data-binding-block>
          <p>{{t('本次改动需要整项目同步。请完成剩余绑定并重新构建，再审阅差异。仅当生成文件完整、只调整一个已绑定页面且不改变插槽和共享资源时，才可能单页同步。','Project-wide changes require the remaining bindings. Rebuild and review after binding. Single-page sync requires a clean baseline and changes to just one bound layout without altering slots or shared assets.')}}</p>
          <p>{{blocked[0]}} · {{blocked.length}} {{ t('项阻断','blocking') }}</p>
          <button type="button" v-if="workspace?.pages.some(item=>item.view===blocked[0])" @click="locate(blocked[0]!)">{{t('定位首个阻断页','Go to first blocked page')}}</button>
        </div>
        <ul><li v-for="entry in review.changes" :key="entry.key">
          <strong>{{ entry.key }}</strong>
          <p v-if="entry.before==null && review.pending.includes('src/views/'+entry.key+'.vue')" data-new-view>
            {{t('新页需另行创建并绑定业务视图，布局同步不会创建此文件：','Create and bind this view separately. Layout sync will not create it: ')}}
            <code>{{'src/views/'+entry.key+'.vue'}}</code>
          </p>
          <div class="review-compare">
            <p><small>{{ t('当前','Before') }}</small>{{changeSummary(entry.before)}}</p>
            <p><small>{{ t('变更后','After') }}</small>{{changeSummary(entry.after)}}</p>
          </div>
          <details v-if="typeof entry.before==='object' || typeof entry.after==='object'" :open="changeSummary(entry.before)===changeSummary(entry.after)">
            <summary>{{ t('完整差异','Full changes') }}</summary>
            <pre>{{ JSON.stringify(entry.before,null,2) || '∅' }}</pre>
            <pre>{{ JSON.stringify(entry.after,null,2) || '∅' }}</pre>
          </details>
        </li></ul>
        <details v-if="review.outputs.length>5" data-output-list>
          <summary>{{ t('生成物','Generated files') }} · {{review.outputs.length}}</summary>
          <ul><li v-for="file in review.outputs" :key="file">{{file}}</li></ul>
        </details>
        <p v-else>{{ t('生成物','Generated files') }} · {{ review.outputs.join(', ') || '—' }}</p>
        <details v-if="review.pending.length" :open="review.pending.length<=3">
          <summary>{{t('待绑定视图','Pending views')}} · {{review.pending.length}}</summary>
          <ul><li v-for="path in review.pending" :key="path">{{path}}</li></ul>
        </details>
        <div class="studio-line">
          <button autofocus type="button" :disabled="busy" @click="dialog?.close();review=undefined">{{ t('取消','Cancel') }}</button>
          <UiButton :disabled="busy || !!blocked.length" @click="apply">{{ review.kind==='undo' ? t('确认撤回','Confirm undo') : t('确认同步','Confirm sync') }}</UiButton>
        </div>
      </template>
    </dialog>
  </section>
</template>

<style scoped>
.sync-guide,.binding-guide {font-size:.85rem;line-height:1.55;display:grid;gap:.3rem;scroll-margin-top:4rem}
.sync-guide {margin-block-end:.65rem}
.replace-draft {inline-size:min(27rem,90vw); padding:1.25rem}
.replace-draft > .studio-line {padding:0; margin-block-start:1rem}
.replace-draft p {line-height:1.55; margin:.75rem 0}
.binding-guide {margin-block:.8rem;padding:.75rem 1rem;background:var(--ui-bg-subtle);border-inline-start:.2rem solid var(--ui-brand)}
.active-path,.binding-guide pre {white-space:pre-wrap;overflow-wrap:anywhere;font-size:.82rem}
.active-path {margin-top:.45rem}
.draft-basis {border-inline-start:.2rem solid var(--ui-brand);background:var(--ui-bg-subtle);padding:.6rem .9rem;font-size:.875rem}
.draft-basis,[data-review-evidence] {overflow-wrap:anywhere}
.draft-basis summary {cursor:pointer;color:var(--ui-brand);padding-block:.4rem;font-weight:600}
.draft-basis code {display:block;font-size:.8rem}
.draft-basis pre {white-space:pre-wrap;overflow-wrap:anywhere;max-block-size:14rem;overflow:auto;padding:.75rem;background:var(--ui-bg-canvas)}
.draft-basis h3 {font-size:1rem;margin-block:.75rem .4rem}
.page-map :is(select,input) {max-inline-size:100%;min-inline-size:0}
.page-map [data-page-handoff] {
  box-sizing:border-box; inline-size:100%; min-inline-size:0; resize:vertical; padding:.625rem;
  border:1px solid var(--ui-border-subtle); border-radius:.5rem; background:var(--ui-bg-surface);
  color:var(--ui-text-primary); font:inherit; overflow-wrap:anywhere
}
.page-count {color:var(--ui-text-secondary);font-variant-numeric:tabular-nums}
.page-map [data-studio-filter] {flex:1 1 14rem}
.page-map [data-studio-pages] {flex:2 1 17rem}
@media (max-width:42rem){
  .page-map .page-count {margin-inline-start:auto}
  .page-map :is([data-studio-filter],[data-studio-pages]) {flex-basis:100%;inline-size:100%}
}
.binding-guide .studio-line {margin-top:.25rem}
.binding-guide a {color:var(--ui-brand)}
</style>
