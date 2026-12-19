import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
export type ActivityEvent = {
  command:string; entry:string|null; page:string|null; ok:boolean; duration:number|null
}
export type LayoutCheck = {
  reason:'ok'|'project-invalid'|'manifest-missing'|'manifest-invalid'|'manifest-mismatch'|'files-missing'|'files-unreadable'|'files-empty'|'files-changed'
  pageCount:number; expectedCount:number; matchedCount:number; missingCount:number
  unreadableCount:number; emptyCount:number; changedCount:number; examples:string[]
}
type Page = {id:string;title:string;route:string;view?:string;imported?:boolean}
type Discovery = {
  basis?: 'managed'|'pages'|'app'|'router'|'vite'|'manual'
  framework?: 'vue3'|'nuxt'; skippedPages?:number; entry?:string
}
export type Candidate = Discovery & {id:string;folder:string;kind:'managed'|'vue3';pageCount?:number}
export type Project = {
  id:string; name:string; target:string; gate:string; pages:Page[]; revision:string; ready:boolean
  lock?:{present:boolean;sha256:string|null;targetVersion:string|null;assetCount:number}
  review?:string; bindingPending?:string[]; bindingStatus?:'pending'|'unverified'|'confirmed'
  readOnly?:boolean; retiredAssets?:string[]
  bindingUndoAvailable?:boolean; bindingRecoveryPending?:boolean
  setup?:Discovery & {files:string[];pending:string[];inferredRoutes:boolean;bindings?:{id:string;view:string;layout:string;slot:string}[]}
}
export type Context = {
  page:string; rev:string; rows:string[][]; overlays?:string[]; complete:boolean
  actions?:Record<string,string|string[]>; layout:string; theme:string; motion:string
  icons:string; notes:number; gate:string; view:string
}
type HostStatus = {
  recentProjects?:{key:string;name:string}[]
  activity?: {events:ActivityEvent[];usage:null}; appVersion:string; sourceId?:string|null
  updates:'unconfigured'|'verified'|'invalid'; project:Project|null
  updateInfo?: {
    mode:'offline-only'|'configured'; pubkeyConfigured:boolean; pubkeyInvalid:boolean; endpointsCount:number; requireSignedVersion:boolean
    offlineRelease:{unavailable?:boolean; current:string|null; previous:string|null; staged:string[]; rollbackAvailable:boolean; cliBackupAvailable:boolean}
  }
}
export type IntakeCommand = 'intake_copy'|'intake_choose'|'intake_candidate'|'intake_commit'|'intake_cancel'|'intake_list'
  |'intake_choose_batch'|'intake_commit_batch'|'intake_cancel_batch'
type InitialCommand = 'preview_initial_layout'|'confirm_initial_layout'
type BindingCommand = 'project_binding_scan'|'project_binding_preview'|'project_binding_apply'|'project_binding_undo_preview'|'project_binding_undo'
type SkillCommand = 'project_skill_preview'|'project_skill_install'
type NativeCommand = 'desktop_set_locale'|'project_reopen'|'project_forget'|IntakeCommand|InitialCommand|SkillCommand|BindingCommand|'project_preview'|'project_icon_search'|'desktop_status'|'desktop_update_inspect_offline'|'project_choose'|'project_pick'|'project_setup'|'project_review'|'studio'|'workspace_doctor'|'project_mcp'|'project_cli'
type Api = {core?:{invoke:(name:NativeCommand,args?:Record<string,unknown>)=>Promise<unknown>}}
export const native = (window as Window & {__TAURI__?:Api}).__TAURI__?.core
export const status = shallowRef<HostStatus>()
export const statusBusy = ref(false)
export const statusUnavailable = ref(false)
export const project = shallowRef<Project|null>(null)
export const pageId = ref('')
// In-memory brief per active project and page, shared by Workspace and Studio.
export type PaletteSeeds = {primary:string;secondary:string;cta:string;background:string;text:string}
export const requestedPaletteSeeds = shallowRef<PaletteSeeds & {name:string}>()
export const requestedScenario = ref<{id:string;layoutId?:string}>()
export const designGoals = ref<Record<string,string>>(Object.create(null))
// Keep only the reference position across navigation, never a preview or write intent.
export const referenceVisit = shallowRef<{
  projectId:string; source:string; category:string; search:string; chosen:string
  limit:number; trail:string[]; reading:boolean; scrollTop:number
}>()
// Keep only unsaved text, not the review component, its timers or its preview session.
export const noteDrafts = ref(new Map<string,Map<string,string>>())
// A transient radio choice, never a path, approval, preview or installation result.
export type Client = 'codex'|'dsh'|'opencode'|'claude'|'manual'
export const skillClient = ref<Exclude<Client,'manual'>>('codex')
export const selectedPage = computed(() => project.value?.pages.find(p => p.id === pageId.value))
export const context = shallowRef<Context>()
export type SkillState = 'exact'|'new'|'conflict'
export const diagnostics = shallowRef<{
  layoutDetail?:LayoutCheck; skillStatus?:{codex?:SkillState;dshApp?:SkillState;claude?:SkillState;opencode?:SkillState;repository?:string|null}
  checkedAt:string; checks:Partial<Record<'layout'|'lock'|'project'|'cli'|'mcp'|'writable',boolean>>
}>()
export const contextBusy = ref(false)
export const contextFailed = ref(false)
export const recoveryNeeded = ref(false)
export const choosing = ref(false)
export const projectError = ref<'open'|'setup'|'cancelled'>()
export const dirty = ref(false)
export const writing = ref(false)
let generation = 0
let request = 0
function valid(value:unknown): value is Project {
  const p = value as Project
  return !!p && typeof p.id === 'string' && !!p.id && typeof p.name === 'string'
    && typeof p.ready === 'boolean' && typeof p.revision === 'string'
    && Array.isArray(p.pages) && p.pages.length > 0 && p.pages.every(page =>
      typeof page.title === 'string' && typeof page.route === 'string' && /^[a-z][a-z0-9-]*$/.test(page.id)
      && (page.imported === undefined || typeof page.imported === 'boolean'))
}
function select(value:Project|null) {
  if (value && !valid(value)) throw Error('Invalid project summary')
  const changed = value?.id !== project.value?.id
  if (changed || value?.revision !== project.value?.revision) diagnostics.value = undefined
  if (changed) {requestedScenario.value=undefined;designGoals.value=Object.create(null);dirty.value = false;status.value = undefined}
  if (changed || !value?.ready || value.readOnly) {
    requestedPaletteSeeds.value = undefined
    referenceVisit.value = undefined
    noteDrafts.value = new Map()
    skillClient.value = 'codex'
  }
  project.value = value
  if (changed || !selectedPage.value) pageId.value = value?.pages[0]?.id ?? ''
}
export async function readStatus() {
  if (statusBusy.value || choosing.value || !native) return
  const run = generation
  statusBusy.value = true
  let timeout:number|undefined
  try {
    const value = await Promise.race([
      native.invoke('desktop_status') as Promise<HostStatus>,
      new Promise<never>((_,reject)=>{timeout=window.setTimeout(()=>reject(Error('Status unavailable')),5000)}),
    ])
    if (run !== generation) return
    if (!value || typeof value.appVersion !== 'string' || !['unconfigured','verified','invalid'].includes(value.updates))
      throw Error('Status unavailable')
    select(value.project ?? null)
    status.value = value
    statusUnavailable.value = false
    return true
  } catch (error) {
    if (run !== generation) return
    status.value = undefined
    statusUnavailable.value = true
    if (String(error).includes('PENDING_RECOVERY')) recoveryNeeded.value = true
  } finally {
    clearTimeout(timeout)
    statusBusy.value = false
    if (run !== generation && !choosing.value && project.value) void readStatus()
  }
}
type Folders = {selection:'nested';reason:string;truncated:boolean;items:Candidate[]}
export const folderChoices=shallowRef<Folders>()
let answer:((choice:string|null)=>void)|undefined
export function answerFolder(id:string|null) {
  if (!answer || (id!==null && id!=='retry' && !folderChoices.value?.items.some(item=>item.id===id))) return
  const done=answer
  answer=undefined
  folderChoices.value=undefined
  done(id)
}
function relativeLabel(label:unknown):label is string {
  return typeof label==='string' && !/[:\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(label)
    && label.split('/').every(part=>part && !part.startsWith('.'))
}
function isList(value:unknown):value is Folders {
  const data=value as Folders
  return data?.selection==='nested' && typeof data.truncated==='boolean' &&
    Array.isArray(data.items) && data.items.length<=8 &&
    data.items.every(option=>option && typeof option.id==='string' && /^[0-9a-f]{32}$/.test(option.id)
      && (option.folder==='.' || relativeLabel(option.folder))
      && (option.entry==null ? option.basis!=='manual' : relativeLabel(option.entry) && option.entry.endsWith('.vue'))
      && (option.skippedPages==null || (Number.isSafeInteger(option.skippedPages) && option.skippedPages>=0))
      && (option.pageCount==null || (Number.isSafeInteger(option.pageCount) && option.pageCount>=0))
      && ['managed','vue3'].includes(option.kind))
    && new Set(data.items.map(item=>item.id)).size===data.items.length
}
function recoverFolderChoice(error:unknown):Folders {
  if (!String(error).includes('INVALID_SESSION')) throw error
  return {selection:'nested',reason:'changed',items:[],truncated:false}
}
async function openSelected() {
  let value=await native!.invoke('project_choose')
  while (isList(value)) {
    const current=value
    const choice=await new Promise<string|null>(done=>{answer=done;folderChoices.value=current})
    try {
      value=current.items.length ? await native!.invoke('project_pick',{id:choice==='retry'?null:choice}) : current
    } catch (error) {
      value=recoverFolderChoice(error)
      continue
    }
    if (!choice) return null
    if (choice==='retry') value=await native!.invoke('project_choose')
  }
  return value
}

// Reviews disclose the manifest and all layouts from the native resource inventory.
export function validInitialFiles(owner:Project, files:unknown, setup=false):files is string[] {
  if (!Array.isArray(files) || owner.target!=='vue3') return false
  const allowed = new Set(['.ui-manager/generated.json'])
  if (setup) {
    allowed.add('.ui-manager.json')
    allowed.add('.ui-manager/lock.json')
  }
  const listed = new Set(files)
  return listed.size===files.length && [...allowed].every(file=>listed.has(file))
    && owner.pages.every(page=>listed.has('src/ui-gen/'+page.id+'.layout.vue'))
    && files.every(file=>typeof file==='string' && (allowed.has(file)
      || /^src\/ui-gen\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(file)))
}
export async function chooseProject(setup = false, key?:string) {
  if (!native || choosing.value || writing.value || dirty.value) return
  const prior = project.value
  if (setup && (!prior?.review || prior.ready || !validInitialFiles(prior,prior.setup?.files,true))) return
  generation++
  choosing.value = true
  projectError.value = undefined
  try {
    const value = setup
      ? await native.invoke('project_setup',{projectId:prior!.id,review:prior!.review})
      : key ? await native.invoke('project_reopen',{key}) : await openSelected()
    if (value == null && !setup) {projectError.value='cancelled';return}
    if (!valid(value) || (setup && (!value.ready || value.id !== prior!.id))) throw Error('Invalid selection')
    recoveryNeeded.value = false
    select(value)
  } catch (error) {
    if (String(error).includes('PENDING_RECOVERY')) { recoveryNeeded.value=true;return }
    projectError.value = String(error).includes('cancelled') ? 'cancelled' : setup ? 'setup' : 'open'
  } finally { choosing.value = false }
  if (!projectError.value && project.value) void readStatus()
}
export async function bound<T>(name:InitialCommand|SkillCommand|BindingCommand|'project_preview'|'project_icon_search'|'project_review'|'studio'|'workspace_doctor'|'project_mcp'|'project_cli',args:Record<string,unknown> = {}):Promise<T> {
  const current = project.value
  if (!native || !current?.ready || choosing.value) throw Error('No active project')
  if (current.readOnly && (name!=='project_review' || args.op!=='review pull')) throw Error('READ_ONLY')
  const result = await native.invoke(name,{...args,projectId:current.id}).catch((error:unknown) => {
    if (current.id === project.value?.id && String(error).includes('PENDING_RECOVERY')) recoveryNeeded.value=true
    throw error
  })
  if (current.id !== project.value?.id) throw Error('Project changed')
  return result as T
}
export type LayoutPreview = {revision:string;files:string[];projectId:string;projectRevision:string}
export async function previewInitialLayout():Promise<LayoutPreview> {
  const current=project.value
  if (!current?.ready || dirty.value || writing.value || recoveryNeeded.value) throw Error('NOT_PROJECT')
  const result=await bound<{revision:string;files:string[]}>('preview_initial_layout')
  if (project.value?.revision!==current.revision || typeof result?.revision!=='string'
    || !/^[0-9a-f]{64}$/.test(result.revision) || !validInitialFiles(current,result.files)) throw Error('STALE_REVISION')
  return {projectId:current.id,projectRevision:current.revision,revision:result.revision,files:result.files}
}
export async function confirmInitialLayout(review:LayoutPreview) {
  const current=project.value
  if (!current?.ready || current.id!==review.projectId || current.revision!==review.projectRevision
    || dirty.value || writing.value || recoveryNeeded.value || choosing.value) throw Error('STALE_REVISION')
  writing.value=true
  generation++ // Invalidate any older desktop status reply.
  try {
    const result=await bound<Project>('confirm_initial_layout',{revision:review.revision})
    if (!valid(result) || !result.ready || result.id!==current.id) throw Error('OPERATION_FAILED')
    select(result)
    if (result.revision===current.revision) void readContext()
  } finally { writing.value=false }
}
export async function readContext() {
  const run = ++request
  const id = pageId.value
  context.value = undefined
  contextFailed.value = false
  contextBusy.value = false
  if (!project.value?.ready || project.value.readOnly || !selectedPage.value) return
  contextBusy.value = true
  try {
    const result = await bound<Context>('project_review',{op:'context',payload:{pageId:id}})
    if (run !== request) return
    if (result?.page !== id || !Array.isArray(result.rows) || !result.rows.every(Array.isArray)) throw Error('Invalid page')
    context.value = result
  } catch {
    if (run === request) contextFailed.value = true
  } finally {
    if (run === request) contextBusy.value = false
  }
}
watch([pageId,() => project.value?.id,() => project.value?.revision,() => project.value?.ready,() => project.value?.readOnly], readContext)

// Copy only the visible line. A late clipboard failure must not focus a different page.
export function useHandoffCopy(line:()=>string) {
  const target=ref<HTMLElement>()
  const feedback=ref<'copied'|'manual'>()
  let serial=0
  function clear(){
    serial++
    feedback.value=undefined
  }
  watch(line,clear,{flush:'sync'})
  onScopeDispose(clear)
  async function copy(){
    const text=line()
    const element=target.value
    if(!text || /[\r\n]/.test(text) || !element || element.textContent!==text)return
    const opener=document.activeElement
    clear()
    const ticket=serial
    const current=()=>ticket===serial && element===target.value && element.isConnected && line()===text
    try{
      await navigator.clipboard.writeText(text)
      if(current())feedback.value='copied'
    }catch{
      if(!current())return
      feedback.value='manual'
      if(document.activeElement===opener){
        element.focus()
        window.getSelection()?.selectAllChildren(element)
      }
    }
  }
  return {target,feedback,copy,clear}
}
