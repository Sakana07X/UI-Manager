import { computed, onActivated, onMounted, ref, watch } from 'vue'
import { project as workspace, dirty, writing, pageId } from '../host'
import { t } from '../preferences'
import { assetRevision, insertion, iconId } from '../assetBridge'
import { slots, copy, type DocumentState, type Draft, type DraftEvidence } from './model'
import type { StudioBridge } from './bridge'
import { useStudioTask } from './useStudioTask'

function draftKey(draft?:Draft) {
  return JSON.stringify(draft, (_,value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map(key => [key,value[key]]))
  })
}

export function useStudioDocument(call:StudioBridge) {
  const project = ref<DocumentState>()
  const draft = ref<Draft>()
  const current = ref(pageId.value)
  const loadedRevision=ref('')
  const loadedAssets=ref(-1)
  const page = computed(() => draft.value?.pages.find(p => p.id===current.value) ?? draft.value?.pages[0])
  const baseline = computed(() => draftKey(project.value?.draft))
  const changed = computed(() => baseline.value !== draftKey(draft.value))
  // Keep the user's selected sources beside (not inside) the editable layout.
  // A local save can restore the selection. Preview, sync and recipes never carry it.
  const evidence=ref<DraftEvidence>()
  const evidenceStale=ref(false)
  const state={project,draft,page,current,changed,loadedRevision,loadedAssets,evidence,evidenceStale,
    ...useStudioTask(changed)}
  async function load() {
    const doc = await call('studio read',{}) as DocumentState
    loadedRevision.value = workspace.value?.revision ?? ''
    project.value = doc
    evidence.value=undefined
    evidenceStale.value=false
    draft.value = copy(doc.draft)
    if (!doc.draft.pages.some(p => p.id === current.value)) current.value = doc.draft.pages[0]!.id
    loadedAssets.value = assetRevision.value
    consumeIcon(state)
  }
  observeDocument(state,load)
  return {...state,load}
}

type DocumentSessionState=Omit<ReturnType<typeof useStudioDocument>,'load'>

function observeDocument(state:DocumentSessionState,load:()=>Promise<void>) {
  const {run,changed,busy,draft,current,evidence,evidenceStale,loadedRevision,loadedAssets}=state
  onMounted(() => run(load))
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
    }
    if (!changed.value && (loadedRevision.value !== workspace.value?.revision || loadedAssets.value!==assetRevision.value)) void run(load)
    else consumeIcon(state)
  })
}

function consumeIcon(state:DocumentSessionState) {
  const {draft,current,project,status,failure,loadedRevision,loadedAssets}=state
  const item = insertion.value
  if (!item) return
  insertion.value = undefined
  const entry = draft.value?.pages.find(p => p.id===item.page)
  const block = entry && slots(entry).find(b => b.id===item.slot)
  if (!block || !iconId.test(item.icon) || item.projectId!==workspace.value?.id ||
      item.revision!==workspace.value.revision || item.revision!==loadedRevision.value ||
      item.page!==pageId.value || project.value?.readOnly || assetRevision.value!==loadedAssets.value) {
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
