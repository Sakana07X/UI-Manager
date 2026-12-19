<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { bound, choosing, diagnostics, dirty, project, recoveryNeeded, type Client, type SkillState, useHandoffCopy, writing } from '../host'
import { t } from '../preferences'
type State = SkillState|'manual'
const emit = defineEmits<{state:[value:{state?:SkillState;parent:boolean}]}>()
type SkillFile = {path:string;state:State;content:string;sha256:string}
type Workspace='app'|'choose'|'selected'
type Scope={
  kind:'app'|'parent';appName:string;workspaceName:string;appRelative:string
  gitRoot:'app'|'parent'|'unknown';appGit:boolean
}
type Plan = {client:Client;state:State;revision:string;files:SkillFile[];scope?:Scope}
const props = defineProps<{client:Client;scopeId:string}>()
const clientChoice=computed(()=>props.client)
const destinations={codex:'.agents/skills/ui-manager/',dsh:'.dsh/skills/ui-manager/',claude:'.claude/skills/ui-manager/',opencode:'.opencode/skills/ui-manager/',manual:'ui-manager/'}
const destination=computed(()=>destinations[clientChoice.value])
const files = ['SKILL.md','references/browser-verification.md']
const scoped = computed(()=>project.value?.ready && !project.value.readOnly && !recoveryNeeded.value && !choosing.value)
const plan = shallowRef<Plan>()
const working = ref<'install'|'choose'|Client>()
defineExpose({working})
const scope = computed(()=>plan.value?.scope)
const repository=computed(()=>diagnostics.value?.skillStatus?.repository)
const dshRequest=computed(()=>{
  if(!scoped.value || !scope.value || plan.value?.state!=='exact')return ''
  if(props.scopeId==='all')return '/ui-manager '+t('只读检查整个项目，运行 check --all --json，报告阻断项和警告。','Check the whole project with check --all --json and report blockers and warnings without edits.')
  return '/ui-manager '+t('只读检查 ','Check only the saved source binding for ')+props.scopeId.replace(/^page:/,'')+t(' 的布局绑定',' without edits')
})
const {target:requestLine,feedback:requestFeedback,copy:copyRequest}=useHandoffCopy(()=>dshRequest.value)
const notice = ref<'cancelled'|'stale'|'unavailable'|'conflict'|'unknown'|'workspace'>()
const key = computed(()=>clientChoice.value==='dsh'?'dshApp':clientChoice.value==='manual'?'codex':clientChoice.value)
const local = computed(()=>clientChoice.value==='manual'?undefined:diagnostics.value?.skillStatus?.[key.value])
const readiness = computed(()=>{
  if(notice.value==='conflict')return 'conflict'
  if(notice.value && notice.value!=='cancelled')return undefined
  const result = plan.value
  return result && result.client===clientChoice.value && result.state!=='manual' ? result.state : local.value
})
watch([readiness,scope],([state,current])=>emit('state',{state,parent:current?.kind==='parent'}),{immediate:true})
const copied = ref<string>()
const root = ref<HTMLElement>()
const summary = ref<HTMLElement>()
const installed = ref(false)
let epoch=0
let opener='[data-install-skill]'
function focusOpener(){
  root.value?.querySelector<HTMLButtonElement>(opener)?.focus()
}
function reset() {
  epoch++
  plan.value=undefined
  working.value=undefined
  notice.value=undefined
  copied.value=undefined
  installed.value=false
}
watch([()=>project.value?.id,()=>project.value?.revision,scoped,clientChoice],reset,{flush:'sync'})
watch(diagnostics,report=>{
  const state=report?.skillStatus?.[key.value]
  if(!state || scope.value?.kind==='parent' || plan.value?.client==='manual')return
  if(notice.value || (plan.value && plan.value.state!==state))reset()
},{flush:'sync'})
onUnmounted(reset)
function close() {
  if (working.value==='install') return
  reset()
  const run=epoch
  void nextTick(()=>{if(run===epoch)focusOpener()})
}
function escape(e:KeyboardEvent) {
  if (!plan.value && !working.value && !notice.value) return
  e.stopPropagation()
  close()
}
const status = computed(()=>{
  if (working.value==='install')return t('等待系统确认并核对文件…','Awaiting system approval and verifying files…')
  if (working.value==='choose')return t('请在系统窗口选择工作区…','Choose the workspace in the system dialog…')
  if (working.value)return t('正在读取安装预览…','Reading preview…')
  switch(notice.value){
    case 'workspace':return t('无法使用此目录。请选择当前应用目录或向上四级以内的工作区。没有写入文件。','Choose the app folder or a workspace up to four levels above. No files were written.')
    case 'cancelled':return t('已取消，未安装。可重新打开预览。','Cancelled. Nothing installed. Reopen the preview to retry.')
    case 'conflict':return t('目标目录已有内容或不可用。请核对目录，未覆盖任何文件。','The destination is occupied or unavailable. Check the folder. No files were replaced.')
    case 'stale':return t('项目或安装内容已变化，请重新预览。','Project or Skill changed. Review a fresh preview.')
    case 'unavailable':return t('无法读取安装预览。请重新打开项目并检查安装文件。','Preview unavailable. Reopen the project and check the app installation.')
    case 'unknown':return t('无法确认安装结果，请重新核对项目文件。','Installation could not be verified. Check the project files again.')
  }
  switch(plan.value?.state){
    case 'new':return t('将新增 2 个文件，尚未写入。','Two new files. Nothing written yet.')
    case 'exact':return plan.value.client==='dsh'
      ? installed.value?t('DSH Skill 文件已安装并核对。','DSH Skill files installed and verified.')
        :t('此目录已有相同的 DSH Skill 文件，无需重复安装。','Matching DSH Skill files already exist here. No installation needed.')
      : installed.value
      ? t('已安装并核对两个文件。请在客户端中重新打开项目，确认能找到 ui-manager。','Installed and verified both files. Reopen this project in your client and check for ui-manager.')
      : t('项目内已有相同版本，无需重复安装。请在客户端中核对是否已加载。','Matching files already exist. No installation needed. Check that your client loaded the Skill.')
    case 'conflict':return t('目录中有缺失、改动或额外的文件。请手动比较，不会合并或覆盖。','The folder contains missing, changed or extra files. Compare it manually. Nothing will be merged or overwritten.')
    case 'manual':return t('按客户端要求选择 Skill 目录，保留下面的相对路径，分别复制两个文件，保存为 UTF-8、LF 换行。这里只提供文本，不会写入。','Use your client’s Skill directory. Copy both files with the relative paths below, using UTF-8 and LF. This preview writes nothing.')
  }
  if(clientChoice.value==='manual')return t('预览后，把两个文件复制到助手的 Skill 目录。','Preview and copy both files to your assistant’s Skill directory.')
  if(local.value==='exact')return t('当前应用内的 Skill 文件已安装，可预览核对。','Skill files are installed in this app. Preview to review them.')
  if(local.value==='new')return t('当前应用尚未安装 Skill。','Skill not installed in this app.')
  if(local.value==='conflict')return t('当前应用的 Skill 有差异或不可用，请预览核对。','The app Skill differs or is unavailable. Preview to check.')
  return t('尚未检查项目中的 Skill。','Project Skill not checked.')
})
function folderName(value:unknown):value is string {
  return typeof value==='string' && !!value.trim() && value!=='.' && value!=='..'
    && !/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
}
function validScope(data:Scope|undefined,workspace:Workspace,prior?:Scope) {
  if(!data || !folderName(data.appName) || !folderName(data.workspaceName) || typeof data.appGit!=='boolean')return false
  if(data.gitRoot!=='unknown' && data.gitRoot!==data.kind)return false
  if(data.kind==='app') {
    if(data.appName!==data.workspaceName || data.appRelative!=='.' || data.appGit!==(data.gitRoot==='app'))return false
  } else {
    const parts=data.appRelative?.split('/').slice(1)
    if(data.kind!=='parent' || workspace==='app' || !data.appRelative?.startsWith('./') || parts.length>4
      || parts.at(-1)!==data.appName || !parts.every(folderName))return false
  }
  if(workspace!=='selected')return true
  return prior && prior.kind===data.kind && prior.workspaceName===data.workspaceName && prior.appName===data.appName
    && prior.appRelative===data.appRelative && prior.gitRoot===data.gitRoot && prior.appGit===data.appGit
}
function verified(data:Plan,client:Client,workspace:Workspace,prior?:Scope) {
  const folder=destinations[client]
  if(data?.client!==client || typeof data.revision!=='string' || !/^[a-f0-9]{64}$/.test(data.revision)
    || (client!=='manual'?!validScope(data.scope,workspace,prior):data.scope!=null)
    || !(client!=='manual'?['new','exact','conflict']:['manual']).includes(data.state)
    || !Array.isArray(data.files) || data.files.length!==files.length
    || !data.files.every((file,i)=>file?.path===folder+files[i] && typeof file.content==='string' && file.content.length>0
      && typeof file.sha256==='string' && /^[a-f0-9]{64}$/.test(file.sha256)
      && (data.state==='conflict' ? ['new','exact','conflict'].includes(file.state):file.state===data.state))) throw Error('INVALID_PLAN')
  return data
}
function checkInstalled(result:Plan,previous?:Plan) {
  if(result.state!=='exact' || result.files.some((f,i)=>f.sha256!==previous?.files[i]?.sha256))
    throw Error('NOT_VERIFIED')
}
async function inspect(client:Client,install=false,workspace:Workspace='app') {
  if(!scoped.value || working.value || writing.value)return
  const previous=plan.value
  if(install && (dirty.value || previous?.client!==clientChoice.value || previous.state!=='new' || client!==clientChoice.value))return
  if(client!=='manual' && install)workspace='selected'
  if(client!=='manual' && workspace==='selected' && !previous?.scope)return
  if(!install && workspace!=='selected'){
    opener=client==='manual'?'[data-manual-skill]':workspace==='choose'?'[data-dsh-choose]':'[data-install-skill]'
  }
  reset()
  const run=epoch
  working.value=install?'install':workspace==='choose'?'choose':client
  if(install)writing.value=true
  try {
    await review(client,workspace,run,install,previous)
  } catch(error) {
    if(run!==epoch)return
    const code=String(error)
    notice.value=code.includes('cancelled')?'cancelled':code.includes('INVALID_DSH_WORKSPACE')?'workspace':code.includes('CONFLICT')?'conflict'
      :/STALE_REVISION|INVALID_SESSION/.test(code)?'stale':install?'unknown':'unavailable'
  } finally {
    if(install)writing.value=false
    if(run===epoch)await finish(run,client)
  }
}
async function review(client:Client,workspace:Workspace,run:number,install:boolean,previous?:Plan){
  if(install && previous){
    const result=verified(await bound<Plan>('project_skill_install',{client,revision:previous.revision}),client,workspace,previous.scope)
    checkInstalled(result,previous)
  }
  if(run!==epoch)return
  const args=client!=='manual'?{client,workspace}:{client}
  const result=verified(await bound<Plan>('project_skill_preview',args),client,workspace,previous?.scope)
  if(run!==epoch)return
  if(install)checkInstalled(result,previous)
  if(result.scope?.kind!=='parent' && result.state!=='manual' && diagnostics.value?.skillStatus){
    diagnostics.value={...diagnostics.value,skillStatus:{...diagnostics.value.skillStatus,[key.value]:result.state}}
  }
  plan.value=result
  installed.value=install
}
async function finish(run:number,client:Client) {
  working.value=undefined
  await nextTick()
  if(run!==epoch)return
  if(notice.value==='cancelled')focusOpener()
  else summary.value?.focus({preventScroll:true})
  if(client==='dsh' && plan.value?.state==='exact')
    summary.value?.scrollIntoView({block:'center',behavior:'instant'})
}
async function copyFile(file:SkillFile) {
  if(plan.value?.client!=='manual' || !plan.value.files.includes(file))return
  const run=epoch
  try {await navigator.clipboard.writeText(file.content);if(run===epoch)copied.value=file.path}
  catch {if(run===epoch)copied.value='manual'}
}
</script>
<template>
  <section class="skill-entry" ref="root" aria-labelledby="skill-heading" @keydown.esc="escape">
    <h2 id="skill-heading">{{clientChoice==='manual'?t('2 · 手动配置项目 Skill','2 · Set up the Skill manually'):t('2 · 预览并安装项目 Skill','2 · Preview and install the project Skill')}}</h2>
    <template v-if="clientChoice!=='manual'">
      <p><code>{{scope?.workspaceName || t('<应用目录>','<app>')}}/{{destination}}</code></p>
      <p v-if="clientChoice==='dsh'">{{t('DSH 只扫描最近的 .git 仓库根目录，建议选择仓库根。子目录中的 Skill 不会被发现。','DSH scans only the nearest .git root. Choose that root so the Skill is visible.')}}</p>
      <p v-else>{{t('可选当前应用或向上四级以内的工作区。多应用仓库建议选择 .git 根目录，便于共享。','Choose the app or a workspace up to four levels above. Use the .git root to share across a monorepo.')}}</p>
      <small v-if="repository">{{t('最近的仓库根目录','Nearest repository root')}} · <code>{{repository}}/{{destination}}</code></small>
      <small v-if="clientChoice==='codex'">{{t('Codex 从当前目录逐级向上查找 .agents/skills/，直到仓库根目录。','Codex looks for .agents/skills/ from the current directory up to the repository root.')}}</small>
      <small v-else-if="clientChoice==='claude'">{{t('Claude Code 从项目的 .claude/skills/ 加载 Skill。','Claude Code loads project Skills from .claude/skills/.')}}</small>
      <small v-else-if="clientChoice==='opencode'">{{t('OpenCode 使用 .opencode/skills/，也兼容 .agents/skills/。','OpenCode uses .opencode/skills/ and also recognizes .agents/skills/.')}}</small>
    </template>
    <div class="skill-actions">
      <UiButton v-if="clientChoice!=='manual'" data-dsh-choose :variant="clientChoice==='dsh'?undefined:'secondary'" :disabled="!!working || writing || !scoped" @click="inspect(clientChoice,false,'choose')">
        {{t('选择工作区（向上最多四级）','Choose workspace (up to four levels up)')}}
      </UiButton>
      <UiButton v-if="clientChoice!=='manual'" data-install-skill :variant="clientChoice==='dsh'?'secondary':undefined" :disabled="!!working || writing || !scoped" @click="inspect(clientChoice)">
        {{clientChoice==='dsh'?t('预览当前应用目录','Preview current app folder'):(plan?.client===clientChoice || local==='exact' || local==='conflict')?t('重新核对 Skill','Check Skill again'):t('预览安装文件','Preview installation files')}}
      </UiButton>
      <UiButton v-else data-manual-skill :disabled="!!working || writing || !scoped" @click="inspect('manual')">
        {{t('预览两个文件','Preview both files')}}
      </UiButton>
    </div>
    <div :class="{'dsh-progress':clientChoice==='dsh'}">
      <p data-skill-state ref="summary" tabindex="-1" :data-dsh-files="plan?.client==='dsh' ? plan.state : undefined"
        :aria-describedby="clientChoice==='dsh'?'dsh-external':undefined" :role="notice && notice!=='cancelled'?'alert':'status'">
        <template v-if="scope">{{scope.kind==='parent'?t('所选工作区','Selected workspace'):t('应用目录','App folder')}} · </template>{{status}}
      </p>
      <strong v-if="clientChoice==='dsh'" id="dsh-external" data-dsh-catalog="unverified">{{t('请在 DSH 会话中核对是否已加载。','Check in DSH that the Skill loaded.')}}</strong>
    </div>
    <div v-if="clientChoice==='dsh'" class="dsh-guide" data-dsh-guide>
      <div v-if="plan?.state==='exact' && scope" class="dsh-next" data-dsh-next>
        <p>{{t('在','In')}} <bdi>{{scope.workspaceName}}</bdi>{{t(' 新开 DSH 会话，启用本地 Skill 发现。核对列表中 ui-manager 来自下方安装位置后，再输入：',', open a new DSH session with local Skill discovery enabled. Check the source of ui-manager against the destination below, then enter:')}}</p>
        <div v-if="dshRequest" data-handoff="dsh">
          <code ref="requestLine" tabindex="-1" data-dsh-request>{{dshRequest}}</code>
          <UiButton variant="secondary" @click="copyRequest">{{t('复制 DSH 只读请求','Copy read-only DSH request')}}</UiButton>
          <small role="status">{{requestFeedback==='copied'?t('已复制请求，未发送。','Copied request. Nothing sent.'):requestFeedback==='manual'?t('请选中请求后按 Ctrl+C。','Select the request and press Ctrl+C.'):''}}</small>
        </div>
      </div>
      <template v-if="scope">
        <dl :data-dsh-scope="scope.kind">
          <div><dt>{{t('会话工作区','Session workspace')}}</dt><dd><bdi>{{scope.workspaceName}}</bdi></dd></div>
          <div><dt>{{t('受管应用','Managed app')}}</dt><dd><bdi>{{scope.appName}}</bdi> · <code>{{scope.appRelative}}</code></dd></div>
          <div><dt>{{t('安装位置','Destination')}}</dt><dd><code data-dsh-destination>{{scope.workspaceName}}/{{destination}}</code></dd></div>
        </dl>
        <p v-if="scope.kind==='parent'">{{t('已选择应用的上级目录。Skill 安装在工作区，不会覆盖应用内的副本。核对页面时仍以','You selected an ancestor workspace. The Skill goes in this workspace without replacing the app copy. Page checks still target')}} <code>{{scope.appRelative}}</code>{{t(' 为准。','.')}}</p>
        <p v-else>{{t('工作区与应用为同一目录。如果 DSH 打开的是上级目录，可能看不到这里的 Skill，请重新选择。','The workspace and app are the same folder. If DSH opened the parent, this Skill may not appear. Choose that workspace instead.')}}</p>
        <small data-dsh-git>
          {{scope.gitRoot==='unknown'?t('此工作区未确认 .git，DSH 可能采用更上层的仓库根目录。','No .git marker confirmed here. DSH may use an ancestor as its repository root.'):t('此工作区有 .git 标记，仍需在 DSH 核对实际根目录。','This workspace has a .git marker. Verify the actual root in DSH.')}}
          <template v-if="scope.kind==='parent' && scope.appGit">{{t('应用也有 .git，在应用中启动的会话可能看不到工作区的 Skill。','The app also has a .git marker. A session opened inside it may miss the workspace Skill.')}}</template>
        </small>
        <small v-if="plan?.state==='new'">{{t('下一步请在系统确认框核对两个目录的完整路径。','Check both full paths in the system confirmation dialog.')}}</small>
        <UiButton v-else data-dsh-recheck variant="secondary" :disabled="!!working || writing || !scoped" @click="inspect('dsh',false,'selected')">{{t('重新核对此工作区','Recheck this workspace')}}</UiButton>
      </template>
      <small>{{t('未找到时，可请助手直接读取安装目录中的','If not listed, ask the agent to read this file in the installation directory:')}} <code>resources/ui-manager/SKILL.md</code>{{t('。本程序不会启动 DSH 或发送消息。','. No client is launched or messaged.')}}</small>
    </div>
    <div v-if="plan" data-skill-plan :data-state="plan.state">
      <small v-if="plan.client==='dsh'">{{t('以下路径相对于所选工作区。请核对文件内容后再确认。','Paths are relative to the chosen workspace. Review the files before approving.')}}</small>
      <small v-else-if="scope">{{scope.workspaceName}} · {{scope.appRelative}} · {{t('以下为随包文件。文件核对不代表客户端已加载 Skill。','Bundled files below. File verification does not verify client activation.')}}</small>
      <details v-for="file in plan.files" :key="file.path">
        <summary><code>{{file.path}}</code><span v-if="plan.state==='conflict'"> · {{file.state==='exact'?t('一致','Matches'):t('缺失或不同','Missing or different')}}</span></summary>
        <small>SHA-256 · {{file.sha256}}</small>
        <pre tabindex="0">{{file.content}}</pre>
        <UiButton v-if="plan.client==='manual'" variant="secondary" data-copy-skill @click="copyFile(file)">
          {{copied===file.path?t('已复制','Copied'):t('复制文件内容','Copy file contents')}}
        </UiButton>
      </details>
      <small v-if="copied==='manual'" role="status">{{t('请手动选中上方文本复制。','Select and copy the text above manually.')}}</small>
      <small v-if="dirty && plan.state==='new'">{{t('请先处理页面工作台中未同步的草稿。','Resolve pending Studio edits first.')}}</small>
      <div class="skill-actions">
        <UiButton variant="secondary" data-skill-close @click="close">{{plan.state==='new'?t('取消','Cancel'):t('收起','Close')}}</UiButton>
        <UiButton v-if="plan.state==='new'" data-skill-confirm :disabled="writing || dirty || !scoped" @click="inspect(clientChoice,true)">
          <template v-if="scope">{{t('确认安装到工作区','Confirm workspace installation')}} · <bdi>{{scope.workspaceName}}</bdi></template>
          <template v-else>{{t('确认安装到当前项目','Confirm project installation')}}</template>
        </UiButton>
      </div>
    </div>
  </section>
</template>
<style scoped>
.skill-entry { min-inline-size:0; overflow-wrap:anywhere; line-height:1.55 }
.dsh-guide { margin-block:.65rem; border-inline-start:.18rem solid var(--ui-brand); padding-inline:.75rem; overflow-wrap:anywhere }
.dsh-guide dl { display:grid; gap:.2rem; margin-block:.5rem }
.dsh-guide dl > div { display:grid; grid-template-columns:minmax(0,10rem) minmax(0,1fr); gap:0 .75rem }
.dsh-guide dt { color:var(--ui-text-secondary) }
@media (max-width:30rem){
  .dsh-guide dl { gap:.5rem }
  .dsh-guide dl > div { grid-template-columns:minmax(0,1fr) }
}
.dsh-guide dd { margin:0; min-inline-size:0; overflow-wrap:anywhere }
.dsh-guide :is(small,button) { margin-block-start:.5rem }
.dsh-progress {font-size:.875rem}
.dsh-progress [data-dsh-files=exact] {font-weight:650;color:var(--ui-success)}
.dsh-progress strong {font-size:.8125rem;font-weight:400;color:var(--ui-text-secondary)}
.dsh-next code {display:block;padding:.5rem .625rem;margin-block:.4rem .65rem;background:var(--ui-bg-surface);color:var(--ui-brand);border-radius:.375rem;user-select:all}
.skill-entry p { font-size:.875rem; margin:.375rem 0 0 }
.skill-actions { display:flex; flex-wrap:wrap; gap:.5rem; margin-block:.65rem .25rem }
.skill-entry code,.skill-entry pre { white-space:pre-wrap; overflow-wrap:anywhere; font:.8125rem/1.6 var(--ui-mono) }
.skill-entry pre { max-block-size:15rem; padding:.75rem; overflow:auto; background:var(--ui-bg-surface); border-radius:var(--ui-control-radius) }
.skill-entry small { display:block; font-size:.8125rem; color:var(--ui-text-secondary) }
.skill-entry summary { padding:.5rem 0; color:var(--ui-brand); cursor:pointer }
.skill-entry button { white-space:normal; max-inline-size:100% }
.skill-entry [role=alert] { color:var(--ui-danger) }
</style>
