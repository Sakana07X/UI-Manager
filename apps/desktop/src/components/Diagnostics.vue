<script setup lang="ts">
import {computed, nextTick, onDeactivated, onMounted, ref, shallowRef, watch} from 'vue'
import {t, lang} from '../preferences'
import {UiButton, UiCard, UiDialog} from '@ui-manager/components'
import ToolIcon from './ToolIcon.vue'

type Report = {kind:string; layoutDetail?:LayoutCheck; checks:Partial<Record<keyof typeof checks, boolean>>}
import {
  bound, choosing, confirmInitialLayout, diagnostics, dirty, pageId, previewInitialLayout,
  project, recoveryNeeded, writing, type LayoutCheck, type LayoutPreview,
} from '../host'

const checks = {project: '项目简报', lock: '版本锁', layout: '页面布局', cli: '命令行', writable: '可写性预检'}
const names = {project:'Project brief', lock:'Asset lock', layout:'Layouts', cli:'Command line', writable:'Write access'}
const keys = Object.keys(checks) as (keyof typeof checks)[]
const results = ref<Partial<Record<keyof typeof checks, boolean>>>({})
const busy = ref(false)
const failed = ref(false)
const expanded = ref(false)
const completed = ref('')
const hints = computed(()=>({
  project:t('检查当前项目的 UI-Manager 简报是否可用。请核对项目目录和 .ui-manager.json，保留已有配置。','Checks the project brief. Verify the project folder and .ui-manager.json. Keep the existing configuration.'),
  lock:t('检查项目的资产锁。请核对 .ui-manager/lock.json 与简报使用的版本，不要直接删除或覆盖锁。','Checks the project asset lock. Compare .ui-manager/lock.json with the brief. Do not delete or overwrite it.'),
  cli:t('检查本机命令行工具。请在“连接 Agent”中核对本机工具状态；这不代表 Agent 已连接。','Checks the local CLI, not an agent connection. Review local tools under Connect agent.'),
  writable:t('只读预检，未尝试写文件。请核对项目目录的写入权限和只读属性。','Read-only preflight. No file was written. Check permissions and read-only attributes for this project.'),
  layout:t('核对生成清单、公共资源及每页布局文件的完整性。这不检查业务页面是否已绑定。','Verifies the generated manifest, shared assets and page layouts. It does not check whether your views are bound.'),
}))
function layoutReason(detail?:LayoutCheck) {
  switch(detail?.reason) {
    case 'ok':return t('已核对生成文件。','Generated files verified.')
    case 'project-invalid':return t('项目简报无法验证。请先检查简报和版本锁。','Cannot verify the brief. Check the project brief and lock first.')
    case 'manifest-missing':return t('缺少 .ui-manager/generated.json，尚不能核对各页文件。','No .ui-manager/generated.json was found. Individual files could not be verified.')
    case 'manifest-invalid':return t('无法读取生成清单，或其中的摘要格式不正确。','The generated manifest could not be read or its checksums are invalid.')
    case 'manifest-mismatch':return t('清单列出的文件与项目预期文件不一致，尚未逐个核对。','The manifest lists a different set of files than expected. Individual files have not been checked.')
    case 'files-missing':return t('找不到部分生成文件。','Some generated files are missing.')
    case 'files-empty':return t('部分生成文件是空文件。','Some generated files are empty.')
    case 'files-unreadable':return t('无法安全读取部分生成文件。','Some generated files could not be read safely.')
    case 'files-changed':return t('部分文件与上次生成时的内容不一致。先核对差异，不要直接覆盖。','File contents differ from the manifest. Review the differences before overwriting anything.')
    default:return t('没有返回具体原因，无法判断是清单还是布局文件有问题。','No specific reason was returned. The manifest and individual files have not been distinguished.')
  }
}
type Key = keyof typeof checks
const active = ref<Key>()
const detail = computed(()=>diagnostics.value?.layoutDetail)
const missing = computed(()=>results.value.layout===false && detail.value?.reason==='manifest-missing')
const preview = shallowRef<LayoutPreview>()
const action = ref<'preview'|'confirm'>()
const notice = ref<'cancelled'|'conflict'|'stale'|'failed'|'saved'|'dependency'>()
const prompt = ref<HTMLElement>()
const available = computed(()=>missing.value && !busy.value && !choosing.value && !writing.value
  && !recoveryNeeded.value && !dirty.value && !project.value?.readOnly && project.value?.target==='vue3'
  && results.value.project===true && results.value.lock===true && results.value.writable!==false)
const message = computed(()=>{
  switch(notice.value){
    case 'cancelled': return t('已取消，未生成布局。','Cancelled. No layouts were created.')
    case 'conflict': return t('发现已有文件或本地修改。请先核对文件差异，不会覆盖已有内容。','Existing files or local changes detected. Review the differences. No files will be overwritten.')
    case 'stale': return t('项目或文件清单已变化。请重新打开项目，核对最新预览。','The project or file list changed. Reopen the project and review a new preview.')
    case 'dependency': return t('生成工具或项目依赖不可用。请检查安装和项目版本锁。','Generation tools or dependencies are unavailable. Check your installation and project lock.')
    case 'failed': return t('操作未完成。请重新诊断并检查文件和写入权限，重试前需再次预览。','Could not finish. Run checks again and verify files and permissions. Review a new preview before retrying.')
    case 'saved': return results.value.layout===true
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
  dismiss()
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
const pinned = ref<Key>()
const focused = ref<Key>()
const copied = ref<'copied'|'manual'>()
function show(key:Key) {
  active.value=key
  copied.value=undefined
}
const help=ref<HTMLElement>()
function toggle(key:Key) {
  if (pinned.value===key) dismiss()
  else {pinned.value=key;show(key);void nextTick(()=>help.value?.focus({preventScroll:true}))}
}
function dismiss() {
  active.value=undefined
  pinned.value=undefined
  focused.value=undefined
  copied.value=undefined
}
function closeDetail() {
  if (help.value?.contains(document.activeElement)) {
    const control=help.value.closest('.report')?.querySelector<HTMLButtonElement>('[data-check="'+active.value+'"]')
    control?.focus({preventScroll:true})
  }
  dismiss()
}
function leave() {
  if (!focused.value) active.value=pinned.value
}
function blur(e:FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node|null)) {
    focused.value=undefined
    active.value=pinned.value
  }
}
const examples=computed(()=>detail.value?.examples?.slice(0,3).filter(file=>
  /^src\/ui-gen\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(file))??[])
function affected(file:string) {
  return project.value?.pages.find(p=>file==='src/ui-gen/'+p.id+'.layout.vue')
}
const reason=computed(()=>layoutReason(detail.value))
const reportText=computed(()=>[
  t('请在当前项目中核查 UI-Manager 生成文件。','Check the generated UI-Manager files in this project.'),
  reason.value,
  ...examples.value,
  t('请先核对简报、锁和生成文件差异。不要覆盖人工修改；需重新生成时先说明影响并请求确认。生成后再次运行诊断。','First inspect the brief, lock and any local edits. Preserve manual changes. Explain any regeneration and ask for approval before writing. Run diagnostics again afterwards.'),
  'ui-manager doctor --json',
  t('确认后按需生成：','Generate only after approval: ')+'ui-manager build --json',
].join('\n'))
async function copyReport() {
  const text=reportText.value
  pinned.value='layout'
  try {await navigator.clipboard.writeText(text);if(active.value==='layout' && text===reportText.value)copied.value='copied'}
  catch {if(active.value==='layout' && text===reportText.value)copied.value='manual'}
}
watch(active,(key,_,cleanup)=>{
  if (!key) return
  const escape=(e:KeyboardEvent)=>{ if(e.key==='Escape')closeDetail() }
  window.addEventListener('keydown',escape)
  cleanup(()=>window.removeEventListener('keydown',escape))
})
function openPage(file:string) {
  const page=affected(file)
  if(page)pageId.value=page.id
}
async function inspect(afterWrite=false) {
  if (busy.value || action.value) return
  discardPreview()
  if (!afterWrite) notice.value=undefined
  dismiss()
  busy.value = true
  failed.value = false
  completed.value = ''
  results.value = {}
  try {
    diagnostics.value = undefined
    const report = await bound<Report>('workspace_doctor')
    if (report.kind !== 'doctor' || !report.checks) throw new Error()
    results.value = report.checks
    diagnostics.value = report
    if (!healthy.value) expanded.value = true
    completed.value = new Date().toLocaleTimeString('zh-CN', {hour12:false})
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
const passed = computed(() => keys.filter(key => results.value[key] === true).length)
const healthy = computed(() => passed.value === keys.length)
onMounted(()=>inspect())
watch(() => project.value?.revision,()=>{
  if (action.value==='confirm')return // Recheck once when the native call finishes, even if revision is unchanged.
  discardPreview()
  void inspect()
})
</script>

<template>
  <UiCard class="panel report" aria-labelledby="diagnostics-title" @mouseleave="leave" @focusout="blur">
    <header class="bar">
      <div class="check-heading">
        <button type="button" class="expand-checks" aria-controls="project-checks" :aria-expanded="expanded" :aria-label="expanded?t('收起诊断详情','Hide check details'):t('展开诊断详情','Show check details')" @click="dismiss();expanded=!expanded"><ToolIcon :name="expanded?'chevron-down':'chevron-right'" /></button>
        <span class="score" :class="{pass:healthy}" aria-hidden="true">
          <strong>{{ completed ? passed : '–' }}</strong> / {{ keys.length }}
        </span>
        <div>
          <h2 id="diagnostics-title">{{ t('工作区诊断','Workspace checks') }}</h2>
          <p role="status" data-testid="doctor-status">
            {{ busy ? t('正在诊断…','Checking workspace…') : failed ? t('诊断不可用，请检查本地 CLI 后重试。','Diagnostics unavailable. Check the local CLI and retry.') : completed ? t('只读检查 · ','Read-only check · ') + completed : t('尚未检查','Not checked') }}
          </p>
        </div>
      </div>
      <UiButton variant="quiet" :aria-busy="busy" :aria-disabled="busy || !!action" :disabled="!!action" @click="inspect()">
        <ToolIcon name="refresh" />{{ t('重新诊断', 'Run again') }}
      </UiButton>
    </header>
    <dl id="project-checks" class="checks" :class="{settled:!busy, expanded}">
      <div v-for="key in keys" :key="key">
        <dt>
          <button type="button" :data-check="key" :aria-expanded="active===key"
            :aria-controls="active===key ? 'check-detail' : undefined" :aria-describedby="active===key ? 'check-explain' : undefined"
            @mouseenter="show(key)" @focus="focused=key;show(key)" @click="toggle(key)">
            {{ lang === 'zh' ? checks[key] : names[key] }}
          </button>
        </dt>
        <dd :class="{pass:results[key] === true, warn:results[key] === false}">
          <ToolIcon :name="results[key] === true ? 'check' : results[key] === false ? 'warning' : 'unknown'" />
          <span>{{ results[key] === true ? t('通过','Passed') : results[key] === false ? t('需检查','Needs review') : t('未确认','Unknown') }}</span>
        </dd>
      </div>
    </dl>
    <section v-if="active" id="check-detail" ref="help" tabindex="-1" :data-check-detail="active" class="check-help">
      <div>
        <strong>{{ lang==='zh'?checks[active]:names[active] }}</strong>
        <button type="button" @click="closeDetail">{{ t('收起','Close') }}</button>
      </div>
      <p id="check-explain">{{ hints[active] }}</p>
      <template v-if="active==='layout' && completed">
        <strong>{{ results.layout===true ? t('已通过产物检查。','Generated file check passed.') : reason }}</strong>
        <p v-if="detail && (detail.reason.startsWith('files-') || detail.reason==='ok')" data-layout-counts>
          {{ t('一致','Matched') }} {{detail.matchedCount}}/{{detail.expectedCount}} ·
          {{t('缺失','Missing')}} {{detail.missingCount}} · {{t('空文件','Empty')}} {{detail.emptyCount}} ·
          {{t('无法读取','Unreadable')}} {{detail.unreadableCount}} · {{t('有改动','Changed')}} {{detail.changedCount}}
        </p>
        <template v-if="results.layout===false">
          <div v-for="file in examples" :key="file">
            <code>{{file}}</code>
            <RouterLink v-if="affected(file)" to="/studio" @click="openPage(file)">{{t('打开此页','Open page')}} · {{affected(file)?.id}}</RouterLink>
          </div>
          <p v-if="!missing">{{t('先让开发助手核对清单和本地修改，确认后再生成布局，回到这里点「重新诊断」。','Have your coding assistant inspect the manifest and edits. Approve generation if needed, then return and select Run again.')}}</p>
          <button type="button" data-diagnostic-copy @click="copyReport">{{ copied==='copied'?t('已复制诊断说明','Instructions copied'):t('复制给开发助手核查','Copy diagnostic instructions') }}</button>
          <pre v-if="copied==='manual'">{{reportText}}</pre>
        </template>
      </template>
    </section>
    <p v-else-if="results.layout===false && !missing && expanded" class="check-help">{{ reason }} {{t('点「页面布局」查看下一步。','Select Layouts for next steps.')}}</p>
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
  </UiCard>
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
.checks>div {position:relative}
.checks dt button {padding:0; font:inherit; color:inherit; text-align:start; text-decoration:underline dotted; text-underline-offset:.2em}
.checks dt button::after {content:"";position:absolute;inset:0}
.checks dt button:is(:hover,:focus-visible,[aria-expanded=true]) {color:var(--ui-brand)}
.check-help {grid-column:1/-1; display:grid; gap:.5rem; min-inline-size:0; padding-block:.6rem; border-top:1px solid var(--rule); font-size:.85rem; line-height:1.55}
.check-help>div {display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:.35rem}
.check-help :is(button,a) {font:inherit; color:var(--ui-brand); text-decoration:underline; padding:.2rem 0; justify-self:start}
.check-help :is(code,pre) {white-space:pre-wrap;overflow-wrap:anywhere}
</style>
