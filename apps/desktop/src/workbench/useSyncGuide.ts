import { computed, type Ref } from 'vue'
import { project as workspace } from '../host'
import { t } from '../preferences'
import { slots, type DocumentState, type Draft, type Page } from './model'

export function useSyncGuide(project:Ref<DocumentState|undefined>, draft:Ref<Draft|undefined>,
  page:Ref<Page|undefined>, busy:Ref<boolean>, changed:Ref<boolean>) {
  const pending = computed(() => workspace.value?.bindingPending?.length ?? 0)
  const imported=computed(()=>workspace.value?.bindingStatus==='unverified' || !!pending.value)
  const syncReason=computed(()=>{
    if (busy.value) return t('正在处理，请稍候。','Working. Please wait.')
    if (project.value?.readOnly || workspace.value?.readOnly) return t('项目只读，无法同步。','This project is read-only.')
    if (!draft.value) return t('请先重新读取草稿。','Reload the draft before syncing.')
    if (changed.value) return t('点「审阅差异」核对改动，或先保存草稿。','Select Review changes to compare edits, or save a draft first.')
    const single = page.value && slots(page.value).length === 1
    if (single && imported.value)
      return t('先到工作区批量核对绑定。单区块无法排序，绑定全部导入页后可同步项目密度。','Check page bindings in Workspace. A single section cannot be reordered. Bind all imported pages to sync project density.')
    if (single)
      return t('可在「主题」调整项目密度。单区块无法排序，切换预览外观不会修改草稿。','Try changing density in Theme. A single section cannot be reordered. Preview appearance leaves the draft unchanged.')
    if (imported.value)
      return t('可调整本页区块顺序。同步前需生成完整布局并绑定本页，全局改动需绑定全部导入页。','Reorder sections on this page. Sync needs complete generated layouts and a bound page. Global changes need all imported pages bound.')
    return t('点选区块可改名或调整行布局，在「主题」调整项目密度。切换预览外观不会修改草稿。','Select a block to rename it or adjust its row. Change density in Theme. Preview appearance leaves the draft unchanged.')
  })
  const syncLabel=computed(()=>busy.value?t('处理中','Working'):!draft.value?t('未读取','Not loaded'):project.value?.readOnly?t('只读','Read-only'):!changed.value?t('暂无改动','No edits'):t('待审阅','Review needed'))
  const canSync = computed(() => !!draft.value && changed.value && !busy.value && !project.value?.readOnly)
  const canUndo = computed(() => !!project.value?.undoDepth && !busy.value && !changed.value && !project.value?.readOnly)
  return {imported,syncReason,syncLabel,canSync,canUndo}
}
