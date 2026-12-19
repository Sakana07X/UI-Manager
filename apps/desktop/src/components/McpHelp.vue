<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { UiButton, UiRadioGroup } from '@ui-manager/components'
import { t } from '../preferences'
import AgentReadiness from './agent/AgentReadiness.vue'
import ProjectSkill from './ProjectSkill.vue'
import { bound, choosing, diagnostics, project, type Client, skillClient, recoveryNeeded, type SkillState, useHandoffCopy } from '../host'

const props=defineProps<{scope:string}>()
const all=computed(()=>props.scope==='all')
const page=computed(()=>project.value?.pages.find(p=>p.id===props.scope.replace(/^page:/,'')))
const checking=ref(false)
let inspection=0
async function inspect(){
  if(!project.value?.ready || project.value.readOnly || recoveryNeeded.value)return
  const run=++inspection
  const {id,revision}=project.value
  const current=()=>run===inspection && project.value?.id===id && project.value.revision===revision
  checking.value=true
  diagnostics.value=undefined
  try{
    const result=await bound<NonNullable<(typeof diagnostics)['value']> & {kind:string}>('workspace_doctor')
    if(current() && result.kind==='doctor' && result.checks)
      diagnostics.value={...result,checkedAt:new Date().toLocaleTimeString()}
  }catch{if(current())diagnostics.value=undefined}
  finally{if(run===inspection)checking.value=false}
}
watch([()=>project.value?.id,()=>project.value?.revision],()=>{if(!diagnostics.value)void inspect()},{immediate:true})
defineEmits<{close:[]}>()
const mode = ref<'cli'|'mcp'>('cli')
const installer = ref<InstanceType<typeof ProjectSkill>>()
const client = ref<Client>(skillClient.value)
watch(client,value=>{
  clear()
  if(value!=='manual')skillClient.value=value
},{flush:'sync'})
watch(mode,()=>{client.value=skillClient.value})
const skill = ref<{state?:SkillState;parent:boolean}>()
const format = ref('json')
const formats = [{ value:'json', label:'JSON' }, { value:'toml', label:'TOML' }]
type Configuration = { command:string; args:['--workspace-dir',string] }
const grant = ref<{kind:'cli'|'mcp';payload:Configuration}>()
const approved = computed(()=>mode.value==='mcp' && grant.value?.kind==='mcp' ? grant.value.payload : undefined)
const cliGrant = computed(()=>mode.value==='cli' && grant.value?.kind==='cli' ? grant.value.payload : undefined)
const pending = ref(false)
const controls = ref<HTMLElement>()
const failure = ref<'cancelled'|'session'|'dependency'|'invalid'|'failed'>()
const failureText = computed(()=>{
  const app=mode.value==='cli'?'ui-manager.exe':'ui-manager-mcp.exe'
  switch(failure.value){
    case 'cancelled':return t('已取消，未显示本机路径。','Cancelled. No local paths were revealed.')
    case 'session':return t('项目已变化或不可用，请重新打开后再试。','The project changed or is unavailable. Reopen it and try again.')
    case 'dependency':return t('无法核验 '+app+'。请检查安装文件后重试。','Could not verify '+app+'. Check the installation and try again.')
    case 'invalid':return t('未能确认 '+app+' 的程序或项目路径，已停止生成。','Could not confirm the '+app+' executable or project path. No output generated.')
    case 'failed':return t('未能获取 '+app+' 的路径，请重试。','Could not obtain the path to '+app+'. Try again.')
    default:return ''
  }
})
const showCli = ref(false)
const found = computed(() => diagnostics.value?.checks[mode.value])
const active = computed(() => project.value?.ready && !project.value.readOnly && !recoveryNeeded.value && (all.value || page.value))
const copied = ref<'settings'|'workflow'|'manual'|'cli'|'probe'>()
let generation = 0
const config = computed(() => {
  if (!approved.value) return ''
  const {command,args} = approved.value
  return format.value === 'toml'
    ? '[mcp_servers.ui-manager]\ncommand = ' + JSON.stringify(command) + '\nargs = ' + JSON.stringify(args)
    : JSON.stringify({mcpServers:{'ui-manager':{command,args}}},null,2)
})
function clear() {
  generation++
  grant.value = undefined
  pending.value = false
  failure.value = undefined
  showCli.value = false
  copied.value = undefined
}
onUnmounted(()=>{inspection++;clear()})
watch([recoveryNeeded,choosing,mode,()=>project.value?.id,()=>project.value?.revision,
  ()=>project.value?.ready,()=>project.value?.readOnly,()=>props.scope],clear,{flush:'sync'})
// A failed recheck revokes only the current method. Pending diagnostics grant nothing.
watch(found,verified=>{
  if (verified===false && (pending.value || grant.value)) clear()
},{flush:'sync'})
watch(format,()=>{copied.value=undefined})
function restoreControl(run:number){
  void nextTick(()=>{
    if(run===generation && (document.activeElement===document.body || controls.value?.contains(document.activeElement)))
      controls.value?.querySelector<HTMLButtonElement>('button:enabled')?.focus()
  })
}
function hide(){clear();restoreControl(generation)}
const localPath = (path:unknown):path is string => typeof path === 'string'
  && /^[a-z]:[\\/]/i.test(path) && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(path)
  && path.slice(3).split(/[\\/]/).every(part=>part && !/[<>:"|?*]|[. ]$/.test(part))
async function reveal() {
  if (pending.value || !active.value) return
  clear()
  const run = generation
  pending.value = true
  try {
    const kind = mode.value
    const result = await bound<Configuration>(kind==='cli'?'project_cli':'project_mcp')
    if (run !== generation) return
    const expected = kind==='cli'?/[\\/]ui-manager\.exe$/i:/[\\/]ui-manager-mcp\.exe$/i
    if (!localPath(result?.command) || !expected.test(result.command) || Object.keys(result).sort().join(',')!=='args,command'
      || !Array.isArray(result.args) || result.args.length !== 2 || result.args[0] !== '--workspace-dir'
      || !localPath(result.args[1]) || (kind==='cli' && /[\u2018-\u201b]/.test(result.command+result.args[1]))) {
      failure.value='invalid'
      return
    }
    grant.value={kind,payload:{command:result.command,args:['--workspace-dir',result.args[1]]}}
  } catch (error) {
    if (run !== generation) return
    const code=String(error)
    failure.value=code.includes('cancelled')?'cancelled':code.includes('DEPENDENCY')?'dependency'
      :/INVALID_SESSION|NOT_PROJECT|ASSET_REMOVED/.test(code)?'session':'failed'
  } finally {
    if (run === generation) {pending.value=false;restoreControl(run)}
  }
}
const workflow = computed(() => !approved.value?'':all.value?[
  t('先用 tools/list 确认 check 可用，再以只读模式核对整个项目。','Use tools/list to confirm check is available, then run this read-only project check.'),
  JSON.stringify({workspaceDir:approved.value.args[1],all:true,fix:false}),
  t('报告门禁结果、阻断项和警告，不要修改文件。','Report the gate result, blockers and warnings without editing files.'),
].join('\n'):[
  t('请只在当前项目核对连接。先用 tools/list 确认有 context，再调用 context，参数如下：','Verify this project only. Confirm context appears in tools/list, then call context with:'),
  JSON.stringify({workspaceDir:approved.value?.args[1],pageId:page.value?.id}),
  t('请返回 page、view 和 rows 供我核对。不要生成、修复或修改文件。','Return page, view and rows for comparison. Do not generate, fix or edit files.'),
].join('\n'))
// The native approval is the only source of paths. Check CLI presence separately.
// PowerShell treats typographic single quotation marks as string delimiters too.
function command(op:'context'|'review pull'|'binding status'|'check') {
  const config = cliGrant.value
  const id = page.value?.id
  if (!config || (all.value ? op!=='check' : !id || !/^[a-z][a-z0-9-]*$/.test(id))) return ''
  const binary = config.command
  const folder = config.args[1]
  if (/[\u2018-\u201b]/.test(binary+folder)) return ''
  const quote = (s:string) => "'" + s.replaceAll("'","''") + "'"
  const cliPath = quote(binary)
  return '& ' + cliPath + ' ' + op + ' --workspace-dir ' + quote(folder) + (all.value?' --all':' --page ' + id) + ' --json'
}
const bindingCommand=computed(()=>command('binding status'))
const commands=computed(()=>all.value?command('check'):bindingCommand.value
  ? [command('context'),command('review pull'),bindingCommand.value,command('check')].join('\n') : '')
const probe = computed(() => all.value ? command('check') || 'ui-manager check --all --json' : command('context') || 'ui-manager context --page ' + page.value?.id + ' --json')
const handshake = computed(()=>{
  if(mode.value!=='cli' || !active.value || failure.value || pending.value)return ''
  const prefix = commands.value && client.value==='dsh' ? '/ui-manager ' : ''
  const intro = commands.value
    ? t('请在 PowerShell 中只运行这一条命令。','Run only this command in PowerShell. ')
    : t('请先确认项目根目录与 CLI 路径，再从根目录运行。无法确认时请先询问。','Confirm the project root and CLI path before running from that root. Ask if unsure. ')
  if(all.value)return prefix+intro+t('只读核对整个项目，报告门禁结果、阻断项和警告，不要修改文件。 ','Check the whole project. Report the gate result, blockers and warnings without editing files. ')
  return prefix + intro + t('只读核对并返回 page、view 和 rows，不要修改文件。 ','Return page, view and rows without editing files. ')
})
const {target:firstLine,feedback:firstFeedback,copy:copyFirst}=useHandoffCopy(()=>handshake.value?handshake.value+probe.value:'')
const {target:bindingLine,feedback:bindingFeedback,copy:copyBinding,clear:clearBinding}=useHandoffCopy(()=>bindingCommand.value)
async function copy(kind:'settings'|'workflow'|'cli'|'probe') {
  clearBinding()
  const run = generation
  const data = () => kind==='settings' ? config.value : kind==='cli' ? (showCli.value ? commands.value : '')
    : kind==='probe' ? (commands.value?probe.value:'') : workflow.value
  const text = data()
  if (!text || !active.value) return
  try {
    await navigator.clipboard.writeText(text)
    if (run===generation && data()===text) copied.value = kind
  } catch { if (run===generation && data()===text) copied.value = 'manual' }
}
</script>

<template>
  <section id="agent-setup" class="copy-sample" aria-labelledby="agent-heading" @keydown.esc.stop="$emit('close')">
    <AgentReadiness v-model="mode" v-model:client="client" :active="!!active" :found="found" :failed="failure==='dependency'"
      :verified="!!grant" :ready="mode==='cli'?!!commands:!!workflow" :skill="skill?.state" :parent="skill?.parent" :busy="!!installer?.working">
      <UiButton variant="quiet" :disabled="checking" data-agent-recheck @click="inspect">{{t('重新诊断','Run again')}}</UiButton>
    </AgentReadiness>
    <p v-if="!active" data-agent-inactive>
      {{ project?.readOnly || recoveryNeeded ? t('请先恢复可编辑的项目。当前不能生成接入配置。','Recover an editable project before generating a configuration.')
        : t('请先在项目工作区打开本地项目并完成接入，再选择编码助手。','Open and set up a local project in Workspace before choosing an assistant.') }}
    </p>
    <template v-else>
      <ProjectSkill :scope-id="scope" v-if="mode==='cli'" class="step-card" ref="installer" :client="client" @state="skill=$event" />
      <section v-else class="step-card">
        <h2>{{t('2 · 选择客户端配置格式','2 · Choose your client format')}}</h2>
        <UiRadioGroup v-model="format" :options="formats" :label="t('配置格式','Format')" />
        <p>{{t('注册后助手可写入项目，请在客户端开启写入确认。','Registration enables project writes. Require approval in the client.')}}</p>
      </section>
      <section class="step-card output">
        <h2>{{mode==='cli'?t('3 · 确认路径，复制指令','3 · Approve paths and copy your prompt'):t('3 · 确认路径，复制配置','3 · Approve paths and copy your config')}}</h2>
        <slot />
        <div class="authorization" ref="controls" :aria-busy="pending">
          <UiButton v-if="!grant" :data-load-cli="mode==='cli'?'':undefined" :data-load-mcp="mode==='mcp'?'':undefined" :disabled="pending" @click="reveal">
            {{ pending ? t('等待确认…','Awaiting confirmation…') : mode==='cli' ? t('确认路径并生成指令','Approve paths for prompt') : t('确认路径并生成配置','Approve paths for config') }}
          </UiButton>
          <UiButton v-else variant="secondary" data-hide-paths @click="hide">{{ t('隐藏本机路径','Hide local paths') }}</UiButton>
          <small v-if="!grant">{{t('系统确认后才会显示程序和项目路径。','Program and project paths appear only after system approval.')}}</small>
        </div>
        <p v-if="failure" data-path-error :role="failure==='cancelled'?'status':'alert'">{{ failureText }}</p>
        <template v-if="mode==='cli'">
          <p v-if="commands">{{client==='dsh'?t('在选定工作区新开 DSH 会话，核对 Skill 来源后粘贴下方指令。','Start a new DSH session in the chosen workspace, verify the Skill source and paste the prompt.')
            :client==='codex'?t('在 Codex 中重新打开项目，确认已加载 ui-manager，再粘贴下方指令。','Reopen the project in Codex, check that ui-manager loaded and paste the prompt.')
            :t('在助手中打开项目，加载 Skill 后粘贴下方指令。','Open this project in your assistant, load the Skill and paste the prompt.')}}</p>
          <p v-else-if="!failure && !pending && found!==true">{{t('请先检查 CLI 安装文件并重新诊断，确认核验通过后再使用。','Check the installed CLI files and rerun workspace checks. Verify the CLI before using it.')}}</p>
          <div v-if="handshake" data-handoff="first">
            <code ref="firstLine" tabindex="-1">{{handshake}}<span data-agent-probe>{{probe}}</span></code>
            <UiButton :variant="commands?undefined:'secondary'" data-copy-first @click="copyFirst">{{commands?t('复制首条指令（含本机路径）','Copy first instruction with local paths'):t('复制无路径模板','Copy template without paths')}}</UiButton>
            <small role="status">{{firstFeedback==='copied'?t('已复制指令，未发送。','Copied instruction. Nothing sent.'):firstFeedback==='manual'?t('请按 Ctrl+C 复制指令。','Press Ctrl+C to copy the instruction.'):''}}</small>
          </div>
          <div v-if="commands" class="actions">
            <UiButton variant="secondary" data-copy-probe @click="copy('probe')">{{t('复制验证命令','Copy verification command')}}</UiButton>
            <UiButton data-show-cli :aria-expanded="showCli" variant="quiet" @click="showCli=!showCli;copied=undefined">
              {{showCli ? t('收起完整流程','Hide workflow') : t('查看完整流程','Show workflow')}}
            </UiButton>
          </div>
          <div v-if="bindingCommand" data-handoff="binding">
            <p>{{t('只核对本页已保存的源码绑定，不构建、不验证运行效果。','Check only this page’s saved source binding. No build or runtime test.')}}</p>
            <code ref="bindingLine" tabindex="-1">{{bindingCommand}}</code>
            <UiButton variant="secondary" @click="copied=undefined;copyBinding()">{{t('复制只读绑定命令（含本机路径）','Copy read-only binding command with local paths')}}</UiButton>
            <small role="status">{{bindingFeedback==='copied'?t('已复制命令，未执行。','Copied command. Nothing executed.'):bindingFeedback==='manual'?t('请选中命令后按 Ctrl+C。','Select the command and press Ctrl+C.'):''}}</small>
          </div>
          <template v-if="commands && showCli">
            <p v-if="!all">{{ t('先读取页面和批注。binding status 只核对此页已保存的源码绑定；最后的 check 还可能报告项目级问题。两者均不验证运行画面。','Read the page and notes first. Binding status checks only the saved source for this page. The final check may report project-wide issues. Neither verifies the running app.') }}</p>
            <pre data-project-cli>{{ commands }}</pre>
            <UiButton variant="secondary" @click="copy('cli')">{{t('复制含本机路径的命令','Copy commands with local paths')}}</UiButton>
          </template>
        </template>
        <template v-else>
          <template v-if="approved">
            <p data-mcp-approved>{{ t('仅将下方内容合并到可信客户端的对应配置，不要覆盖整个文件。','Merge into the matching settings of a trusted client. Do not replace its whole configuration.') }}</p>
            <pre data-agent-settings>{{ config }}</pre>
            <UiButton variant="secondary" @click="copy('settings')">{{ t('复制项目配置','Copy project configuration') }}</UiButton>
          </template>
          <p v-if="approved">{{t('在客户端重新加载服务，再把下方只读核对指令发给助手。','Reload the service in the client, then send the read-only check below to your assistant.')}}</p>
          <template v-if="approved">
            <pre data-agent-workflow>{{ workflow }}</pre>
            <UiButton variant="secondary" @click="copy('workflow')">{{ t('复制 MCP 工作流','Copy MCP workflow') }}</UiButton>
          </template>
        </template>
        <span role="status">{{ copied === 'manual' ? t('请选中上方内容手动复制。','Select the text above to copy manually.') :
        copied === 'settings' ? t('配置已复制。','Configuration copied.') :
          copied === 'workflow' ? t('MCP 工作流已复制。','MCP workflow copied.') :
          copied ? t('已复制含本机路径的命令。','Copied commands with local paths.') : '' }}</span>
      </section>
    </template>
    <details class="boundaries">
      <summary>{{t('安全与边界说明','Safety and permissions')}}</summary>
      <p><span data-agent-external="unverified">{{t('外部客户端未验证','External client unverified')}}</span> · {{t('请在客户端核对 Skill 或服务是否已加载。不会自动发送消息或修改客户端配置。','Check Skill or service activation in the client. No messages or client settings are sent or changed automatically.')}}</p>
      <p>{{t('仅为当前项目选择一种方式。切换方式、助手、页面或项目后需重新确认路径。安装版不会修改 PATH。','Use one method per project. Changing method, assistant, page or project requires fresh approval. Setup leaves PATH unchanged.')}}</p>
      <p>{{t('UI-Manager CLI + Skill 通过终端运行。安装 Skill 只在确认的目录新增文件，不改业务页面或全局设置。Playwright CLI 只用于浏览器验收。','UI-Manager CLI + Skill runs in a terminal. Skill installation adds files only in the approved folder, leaving source pages and global settings intact. Playwright CLI is for browser testing only.')}}</p>
      <p>{{t('仅在没有终端时使用 MCP stdio。注册后，build 会写入生成文件，刷新时还会更新锁，check(fix=true) 可修复源码，review_resolve 可关闭批注。桌面端不会逐次弹窗，请在客户端设置写入确认。按范围只读调用 check 或 context。','Use MCP stdio only without a terminal. After registration, build writes generated files and can refresh the lock, check(fix=true) can edit sources, and review_resolve can close notes. Require confirmation in your client. The desktop app will not prompt for each call. Use check or context for read-only verification.')}}</p>
    </details>
  </section>
</template>

<style scoped>
.copy-sample {display:grid;gap:var(--ui-gap);grid-template-columns:minmax(0,1fr);font-size:var(--ui-body);overflow-wrap:anywhere;margin-block-end:var(--ui-gap)}
.copy-sample :deep(.step-card) {min-inline-size:0;padding:clamp(.875rem,1.5vw,1.5rem);border:1px solid var(--rule);border-radius:var(--panel-radius);background:var(--paper)}
.copy-sample :deep(.step-card h2) {font-size:1rem;margin:0 0 .875rem}
.boundaries {font-size:.875rem;color:var(--ui-text-secondary)}
.boundaries summary {cursor:pointer;color:var(--ui-brand);font-weight:550;padding-block:.375rem}
@media(min-width:76rem){
  .copy-sample {grid-template-columns:repeat(2,minmax(0,1fr))}
  .copy-sample > :not(.step-card),.output {grid-column:1/-1}
}
.copy-sample p { max-inline-size:80ch; margin-block:.5rem }
.copy-sample small { display:block; font-size:.8125rem; color:var(--ui-text-secondary) }
.copy-sample [data-handoff] code {display:block;user-select:all}
.copy-sample pre,.copy-sample [data-handoff] code { font:.8125rem/1.55 var(--ui-mono); white-space:pre-wrap; overflow-wrap:anywhere;
  max-block-size:18rem; overflow:auto; margin-block:.625rem; padding:.75rem; background:var(--wash); border-radius:var(--ui-control-radius) }
.copy-sample [data-agent-probe] {font-weight:600}
.output p,.output :is(small,span)[role=status] {font-size:.875rem}
.copy-sample [role=status]:empty {display:none}
.copy-sample pre { user-select: all }
.copy-sample .actions { margin-block: .75rem }
.authorization { display:flex; flex-wrap:wrap; gap:.625rem; margin-block:.875rem; align-items:center }
.authorization small { flex:1 1 18rem }
.copy-sample :deep(fieldset) { min-inline-size:0 }
.copy-sample :deep(button) { max-inline-size:100%; white-space:normal }
</style>
