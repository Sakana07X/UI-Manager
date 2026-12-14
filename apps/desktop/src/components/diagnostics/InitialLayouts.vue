<script setup lang="ts">
import {computed,nextTick,onDeactivated,ref,shallowRef,watch} from 'vue'
import {UiButton,UiDialog} from '@ui-manager/components'
import {choosing,confirmInitialLayout,dirty,previewInitialLayout,project,recoveryNeeded,writing,type LayoutPreview} from '../../host'
import {t} from '../../preferences'

const {missing,busy,results,inspect}=defineProps<{
  missing:boolean;busy:boolean;results:{project?:boolean;lock?:boolean;writable?:boolean;layout?:boolean}
  inspect:(afterWrite:boolean)=>Promise<void>
}>()
const emit=defineEmits<{dismiss:[]}>()
const preview = shallowRef<LayoutPreview>()
const action = ref<'preview'|'confirm'>()
const notice = ref<'cancelled'|'conflict'|'stale'|'failed'|'saved'|'dependency'>()
const prompt = ref<HTMLElement>()
const available = computed(()=>missing && !busy && !choosing.value && !writing.value
  && !recoveryNeeded.value && !dirty.value && !project.value?.readOnly && project.value?.target==='vue3'
  && results.project===true && results.lock===true && results.writable!==false)
const message = computed(()=>{
  switch(notice.value){
    case 'cancelled': return t('已取消，未生成布局。','Cancelled. No layouts were created.')
    case 'conflict': return t('发现已有文件或本地修改。请先核对文件差异，不会覆盖已有内容。','Existing files or local changes detected. Review the differences. No files will be overwritten.')
    case 'stale': return t('项目或文件清单已变化。请重新打开项目，核对最新预览。','The project or file list changed. Reopen the project and review a new preview.')
    case 'dependency': return t('生成工具或项目依赖不可用。请检查安装和项目版本锁。','Generation tools or dependencies are unavailable. Check your installation and project lock.')
    case 'failed': return t('操作未完成。请重新诊断并检查文件和写入权限，重试前需再次预览。','Could not finish. Run checks again and verify files and permissions. Review a new preview before retrying.')
    case 'saved': return results.layout===true
      ? t('初始布局已生成并通过检查。业务页面未修改，插槽绑定需另行核实。','Initial layouts created and verified. Your views are unchanged. Check slot bindings separately.')
      : t('已生成初始布局，但还未通过完整性检查。请重新诊断。','Initial layouts created but not verified. Run checks again.')
    default:return ''
  }
})
function reportError(error:unknown) {
  const code=String(error)
  notice.value=code.includes('cancelled')?'cancelled':code.includes('CONFLICT')?'conflict'
    : /STALE_REVISION|INVALID_SESSION/.test(code)?'stale'
    : /DEPENDENCY|ASSET_REMOVED/.test(code)?'dependency':'failed'
}
let previewRequest=0
function discardPreview() {
  if(action.value==='confirm')return
  previewRequest++
  preview.value=undefined
  action.value=undefined
}
const reviewOpen = computed({
  get:()=>!!preview.value,
  set:(open:boolean)=>{if(!open)discardPreview()},
})
onDeactivated(discardPreview)
watch([choosing,dirty,recoveryNeeded],discardPreview)
async function requestPreview(){
  if(action.value || preview.value || !available.value)return
  const run=++previewRequest
  action.value='preview'
  notice.value=undefined
  emit('dismiss')
  try {
    const plan=await previewInitialLayout()
    if(run===previewRequest && available.value)preview.value=plan
  } catch(error) {
    if(run===previewRequest)reportError(error)
  } finally { if(run===previewRequest)action.value=undefined }
}
async function generate(){
  const plan=preview.value
  if(!plan || action.value || !available.value)return
  action.value='confirm'
  try {
    await confirmInitialLayout(plan)
    notice.value='saved'
  } catch(error) {
    reportError(error)
  } finally {
    preview.value=undefined
    action.value=undefined
  }
  if(notice.value!=='cancelled' && !recoveryNeeded.value)await inspect(true)
  await nextTick()
  prompt.value?.focus({preventScroll:true})
}
function reset(afterWrite=false){
  discardPreview()
  if(!afterWrite)notice.value=undefined
}
defineExpose({action,reset,discardPreview})
</script>

<template>
  <section v-if="missing" class="initial-action" data-initial-action>
    <div>
      <strong>{{t('缺少初始布局清单','Initial layout manifest missing')}}</strong>
      <p v-if="dirty">{{t('请先保存并处理编排中的草稿，再生成初始布局。','Resolve your Studio draft before creating initial layouts.')}}</p>
      <p v-else-if="!available && !action">{{t('请先检查项目简报、版本锁、恢复状态和写入权限。','Check the brief, lock, recovery status and write access first.')}}</p>
      <p v-else>{{t('先预览新增文件，确认后再创建 .ui-manager/generated.json 和布局文件。不会改动业务页面。','Preview the new files before creating .ui-manager/generated.json and layouts. Your source views will not change.')}}</p>
    </div>
    <UiButton data-initial-preview aria-haspopup="dialog" :disabled="!available" :aria-disabled="!!action || !available" @click="requestPreview">
      {{ action==='preview'?t('正在准备预览…','Preparing preview…'):t('生成初始布局','Create initial layouts') }}
    </UiButton>
  </section>
  <p v-if="message && !busy" class="initial-status" data-initial-status ref="prompt" tabindex="-1"
    :role="notice==='cancelled' || notice==='saved'?'status':'alert'">{{message}}</p>
  <UiDialog v-model:open="reviewOpen" data-initial-review :title="t('确认生成初始布局','Review initial layouts')" :close-label="t('关闭','Close')">
    <div v-if="preview" class="initial-plan">
      <strong>{{project?.name}} · {{project?.pages.length}} {{t('个页面','pages')}}</strong>
      <p>{{t('仅新增布局清单和布局资源，不覆盖已有文件，不改动简报、版本锁和业务页面。','Only the manifest and layout resources will be created. Existing files, the brief, lock and source views will not be changed.')}}</p>
      <code>.ui-manager/generated.json</code>
      <code>src/ui-gen/ · {{preview.files.length-1}} {{t('个文件','files')}}</code>
      <details data-initial-files>
        <summary>{{t('查看全部新增文件','Review all new files')}} · {{preview.files.length}}</summary>
        <ul><li v-for="file in preview.files" :key="file"><code>{{file}}</code></li></ul>
      </details>
      <p>{{t('生成完成后自动检查。业务页面仍需单独核实插槽绑定。','Checks run after creation. Slot bindings in source views need separate verification.')}}</p>
    </div>
    <template #footer>
      <UiButton variant="secondary" data-initial-cancel :disabled="!!action" @click="discardPreview">{{t('取消','Cancel')}}</UiButton>
      <UiButton data-initial-confirm :disabled="!!action || !available" @click="generate">{{action==='confirm'?t('等待系统确认…','Awaiting confirmation…'):t('确认生成','Confirm creation')}}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.initial-action,.initial-status { grid-column:1/-1; min-inline-size:0; font-size:.875rem; line-height:1.5; overflow-wrap:anywhere }
.initial-action { display:flex; gap:.75rem; align-items:center; flex-wrap:wrap; border-top:1px solid var(--rule); padding-block:.75rem .25rem }
.initial-action>div { flex:1 1 22rem; min-inline-size:0 }
.initial-action p { margin:.2rem 0 0; color:var(--ui-text-secondary) }
.initial-status { margin:.25rem 0 }
.initial-status[role=alert] { color:var(--ui-danger) }
[data-initial-review] { inline-size:min(34rem,100% - 2rem); overflow-wrap:anywhere }
[data-initial-review][open] { display:grid; grid-template-rows:auto minmax(0,1fr) auto }
[data-initial-review] :deep(.uic-body) { overflow-y:auto; overscroll-behavior:contain; padding:.4rem; margin:.5rem -.4rem }
[data-initial-review] :deep(footer) { flex-wrap:wrap }
.initial-plan { display:grid; grid-template-columns:minmax(0,1fr); gap:.5rem; font-size:.875rem; line-height:1.55 }
.initial-plan p { margin:0; color:var(--ui-text-secondary) }
.initial-plan code { white-space:normal; font-size:.8125rem }
.initial-plan summary { cursor:pointer; padding:.5rem 0; color:var(--ui-brand); font-weight:600 }
.initial-plan ul { list-style:none; margin:0; padding:0 }
.initial-plan li { padding:.25rem 0; border-top:1px solid var(--rule) }
</style>
