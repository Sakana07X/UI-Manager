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
  const canSync = computed(() => !!draft.value && changed.value && !busy.value && !project.value?.readOnly)
  const canUndo = computed(() => !!project.value?.undoDepth && !busy.value && !changed.value && !project.value?.readOnly)
  return {imported,syncReason,syncLabel,canSync,canUndo}
}
