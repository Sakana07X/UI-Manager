<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { bound, choosing, diagnostics, dirty, project, recoveryNeeded, selectedPage, skillClient, type SkillState, useHandoffCopy, writing } from '../host'
import { t } from '../preferences'

type Client = 'codex'|'dsh'|'manual'
type State = SkillState|'manual'
const emit = defineEmits<{state:[value:{state?:SkillState;parent:boolean}]}>()
type SkillFile = {path:string;state:State;content:string;sha256:string}
type Workspace='app'|'choose'|'selected'
type Scope={
  kind:'app'|'parent';appName:string;workspaceName:string;appRelative:string
  gitRoot:'app'|'parent'|'unknown';appGit:boolean
}
type Plan = {client:Client;state:State;revision:string;files:SkillFile[];scope?:Scope}
const clientChoice=skillClient
const destinations={codex:'.agents/skills/ui-manager/',dsh:'.dsh/skills/ui-manager/',manual:'ui-manager/'}
const destination=computed(()=>destinations[clientChoice.value])
const files = ['SKILL.md','references/browser-verification.md']
const scoped = computed(()=>project.value?.ready && !project.value.readOnly && !recoveryNeeded.value && !choosing.value)
const plan = shallowRef<Plan>()
const working = ref<'install'|'choose'|Client>()
const scope = computed(()=>plan.value?.client==='dsh'?plan.value.scope:undefined)
const dshRequest=computed(()=>scoped.value && scope.value && plan.value?.state==='exact' && selectedPage.value
  ? '/ui-manager '+t('只读检查 ','Check only the saved source binding for ')+selectedPage.value.id+t(' 的布局绑定',' without edits') : '')
const {target:requestLine,feedback:requestFeedback,copy:copyRequest}=useHandoffCopy(()=>dshRequest.value)
const notice = ref<'cancelled'|'stale'|'unavailable'|'conflict'|'unknown'|'workspace'>()
const key = computed(()=>clientChoice.value==='dsh'?'dshApp':'codex')
const local = computed(()=>diagnostics.value?.skillStatus?.[key.value])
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
// Remember the invoking control only, never a chosen path or an approval.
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
  if (working.value==='choose')return t('请在系统窗口选择 DSH 工作区…','Choose the DSH workspace in the system dialog…')
  if (working.value)return t('正在读取安装预览…','Reading preview…')
  switch(notice.value){
    case 'workspace':return t('无法使用此目录。请选择当前应用目录或它的直属上级目录。没有写入文件。','Choose the app folder or its immediate parent. No files were written.')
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
      ? t('已安装并核对两个文件。请在 Codex 中重新打开项目，确认能找到 ui-manager。','Installed and verified both files. Reopen this project in Codex and check for ui-manager.')
      : t('项目内已有相同版本，无需重复安装。请在 Codex 中核对是否已加载。','Matching files already exist. No installation needed. Check that Codex loaded the Skill.')
    case 'conflict':return t('目录中有缺失、改动或额外的文件。请手动比较，不会合并或覆盖。','The folder contains missing, changed or extra files. Compare it manually. Nothing will be merged or overwritten.')
    case 'manual':return t('按客户端要求选择 Skill 目录，保留下面的相对路径，分别复制两个文件，保存为 UTF-8、LF 换行。这里只提供文本，不会写入。','Use your client’s Skill directory. Copy both files with the relative paths below, using UTF-8 and LF. This preview writes nothing.')
  }
  if(local.value==='exact')return t('当前应用内的 Skill 文件已安装，可预览核对。','Skill files are installed in this app. Preview to review them.')
  if(local.value==='new')return t('当前应用尚未安装 Skill。','Skill not installed in this app.')
  if(local.value==='conflict')return t('当前应用的 Skill 有差异或不可用，请预览核对。','The app Skill differs or is unavailable. Preview to check.')
  return t('尚未检查项目中的 Skill。','Project Skill not checked.')
})
// The session owns the chosen directory. Only basename labels and relative
// locations travel to the renderer; never construct an IPC path from them.
function folderName(value:unknown):value is string {
  return typeof value==='string' && !!value.trim() && value!=='.' && value!=='..'
    && !/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
}
function validScope(data:Scope|undefined,workspace:Workspace,prior?:Scope) {
  if(!data || !folderName(data.appName) || !folderName(data.workspaceName) || typeof data.appGit!=='boolean')return false
  if(data.gitRoot!=='unknown' && data.gitRoot!==data.kind)return false
  if(data.kind==='app') {
    if(data.appName!==data.workspaceName || data.appRelative!=='.' || data.appGit!==(data.gitRoot==='app'))return false
  } else if(data.kind!=='parent' || workspace==='app' || data.appRelative!=='./'+data.appName)return false
  if(workspace!=='selected')return true
  return prior && prior.kind===data.kind && prior.workspaceName===data.workspaceName && prior.appName===data.appName
    && prior.appRelative===data.appRelative && prior.gitRoot===data.gitRoot && prior.appGit===data.appGit
}
function verified(data:Plan,client:Client,workspace:Workspace,prior?:Scope) {
  const folder=destinations[client]
  if(data?.client!==client || typeof data.revision!=='string' || !/^[a-f0-9]{64}$/.test(data.revision)
    || (client==='dsh'?!validScope(data.scope,workspace,prior):data.scope!=null)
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
  if(client==='dsh' && install)workspace='selected'
  if(client==='dsh' && workspace==='selected' && !previous?.scope)return
  if(!install && workspace!=='selected'){
    opener=client==='manual'?'[data-manual-skill]':workspace==='choose'?'[data-dsh-choose]':'[data-install-skill]'
  }
  reset()
  const run=epoch
  working.value=install?'install':workspace==='choose'?'choose':client
  if(install)writing.value=true
  try {
    if(install && previous){
      const result=verified(await bound<Plan>('project_skill_install',{client,revision:previous.revision}),client,workspace,previous.scope)
      checkInstalled(result,previous)
    }
    if(run!==epoch)return
    const args=client==='dsh'?{client,workspace}:{client}
    const result=verified(await bound<Plan>('project_skill_preview',args),client,workspace,previous?.scope)
    if(run!==epoch)return
    if(install)checkInstalled(result,previous)
    if(result.scope?.kind!=='parent' && result.state!=='manual' && diagnostics.value?.skillStatus){
      diagnostics.value={...diagnostics.value,skillStatus:{...diagnostics.value.skillStatus,[key.value]:result.state}}
    }
    plan.value=result
    installed.value=install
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
    <h3 id="skill-heading">{{t('项目 Skill','Project Skill')}}</h3>
    <fieldset class="skill-clients" :disabled="!!working || writing">
      <legend>{{t('选择客户端','Choose a client')}}</legend>
      <label><input type="radio" name="skill-client" v-model="clientChoice" value="codex"> Codex</label>
      <label><input type="radio" name="skill-client" v-model="clientChoice" value="dsh"> DeepSeek Harness (DSH)</label>
    </fieldset>
    <p v-if="clientChoice==='dsh'">{{t('请选择新会话实际打开的目录。仅支持当前应用或它的直属上级目录。先预览，确认后才会写入。','Choose the folder opened in the new session: the current app or its immediate parent. Preview first; nothing is written until approval.')}}</p>
    <p v-else>{{t('先预览，再确认。只写入当前项目的','Preview first, then approve. Only this project’s')}} <code>{{destination}}</code>{{t('，不修改全局设置或业务页面。',' folder is used. Global settings and source views stay unchanged.')}}</p>
    <div class="skill-actions">
      <UiButton v-if="clientChoice==='dsh'" data-dsh-choose :disabled="!!working || writing || !scoped" @click="inspect('dsh',false,'choose')">
        {{t('选择 DSH 会话实际打开的工作区','Choose the workspace open in DSH')}}
      </UiButton>
      <UiButton data-install-skill :variant="clientChoice==='dsh'?'secondary':undefined" :disabled="!!working || writing || !scoped" @click="inspect(clientChoice)">
        {{clientChoice==='dsh'?t('预览当前应用目录','Preview current app folder'):(plan?.client===clientChoice || local==='exact' || local==='conflict')?t('重新核对 Skill','Check Skill again'):t('安装 UI-Manager Skill','Install UI-Manager Skill')}}
      </UiButton>
      <UiButton variant="secondary" data-manual-skill :disabled="!!working || writing || !scoped" @click="inspect('manual')">
        {{t('其他客户端：手动安装','Other clients: manual setup')}}
      </UiButton>
    </div>
    <div :class="{'dsh-progress':clientChoice==='dsh' && plan?.client!=='manual'}">
      <p data-skill-state ref="summary" tabindex="-1" :data-dsh-files="plan?.client==='dsh' ? plan.state : undefined"
        :aria-describedby="clientChoice==='dsh' && plan?.client!=='manual'?'dsh-external':undefined" :role="notice && notice!=='cancelled'?'alert':'status'">
        <template v-if="scope">{{scope.kind==='parent'?t('所选工作区','Selected workspace'):t('应用目录','App folder')}} · </template>{{status}}
      </p>
      <strong v-if="clientChoice==='dsh' && plan?.client!=='manual'" id="dsh-external" data-dsh-catalog="unverified">{{t('DSH 技能列表未验证','DSH Skill catalog unverified')}}</strong>
    </div>
    <div v-if="clientChoice==='dsh' && plan?.client!=='manual'" class="dsh-guide" data-dsh-guide>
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
        <p v-if="scope.kind==='parent'">{{t('已选择应用的直属上级目录。Skill 安装在工作区，不会覆盖应用内的副本。核对页面时仍以','You selected the immediate parent. The Skill goes in this workspace without replacing the app copy. Page checks still target')}} <code>{{scope.appRelative}}</code>{{t(' 为准。','.')}}</p>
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
      <small v-else-if="plan.client!=='manual'">{{project?.name}} · {{t('以下为随包文件。文件核对不代表客户端已加载 Skill。','Bundled files below. File verification does not verify client activation.')}}</small>
      <details v-for="file in plan.files" :key="file.path">
        <summary><code>{{file.path}}</code><span v-if="plan.state==='conflict'"> · {{file.state==='exact'?t('一致','Matches'):t('缺失或不同','Missing or different')}}</span></summary>
        <small>SHA-256 · {{file.sha256}}</small>
        <pre tabindex="0">{{file.content}}</pre>
        <UiButton v-if="plan.client==='manual'" variant="secondary" data-copy-skill @click="copyFile(file)">
          {{copied===file.path?t('已复制','Copied'):t('复制文件内容','Copy file contents')}}
        </UiButton>
      </details>
      <small v-if="copied==='manual'" role="status">{{t('请手动选中上方文本复制。','Select and copy the text above manually.')}}</small>
      <small v-if="dirty && plan.state==='new'">{{t('请先处理未同步的编排草稿。','Resolve pending Studio edits first.')}}</small>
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
.skill-entry { min-inline-size:0; padding:.875rem; background:var(--ui-bg-subtle); border-radius:var(--ui-control-radius); margin-block:.75rem; overflow-wrap:anywhere; line-height:1.55 }
.skill-entry h3 { font-size:.9375rem; margin:0 }
.skill-clients { border:none; padding:0; margin:.5rem 0 0; display:flex; flex-wrap:wrap; gap:0 1rem; min-inline-size:0 }
.skill-clients legend { font-size:.8125rem; color:var(--ui-text-secondary); padding:0 }
.skill-clients label { display:inline-flex; align-items:center; gap:.4rem; cursor:pointer; min-block-size:2.5rem }
.skill-clients input { margin:0; accent-color:var(--ui-brand) }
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
.dsh-progress {display:flex;align-items:center;gap:.3rem 1rem;flex-wrap:wrap;background:var(--ui-bg-subtle);padding:.625rem .75rem;border-radius:.5rem;font-size:.875rem}
.skill-entry .dsh-progress p {margin:0}
.dsh-progress [data-dsh-files=exact] {font-weight:650;color:var(--ui-success)}
.dsh-progress strong {display:inline-flex;align-items:baseline;gap:.4rem;font-size:.8125rem;font-weight:550;color:var(--ui-warning)}
.dsh-progress strong::before {content:"";inline-size:.45rem;block-size:.45rem;flex:none;border-radius:50%;background:currentColor}
.dsh-next code {display:block;padding:.5rem .625rem;margin-block:.4rem .65rem;background:var(--ui-bg-surface);color:var(--ui-brand);border-radius:.375rem;user-select:all}
.skill-entry p { margin:.375rem 0 0 }
.skill-actions { display:flex; flex-wrap:wrap; gap:.5rem; margin-block:.65rem .25rem }
.skill-entry code,.skill-entry pre { white-space:pre-wrap; overflow-wrap:anywhere; font:.8125rem/1.6 var(--ui-mono) }
.skill-entry pre { max-block-size:15rem; padding:.75rem; overflow:auto; background:var(--ui-bg-surface); border-radius:var(--ui-control-radius) }
.skill-entry small { display:block; font-size:.8125rem; color:var(--ui-text-secondary) }
.skill-entry summary { padding:.5rem 0; color:var(--ui-brand); cursor:pointer }
.skill-entry button { white-space:normal; max-inline-size:100% }
.skill-entry [role=alert] { color:var(--ui-danger) }
</style>
