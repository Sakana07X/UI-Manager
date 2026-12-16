<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { UiButton, UiRadioGroup } from '@ui-manager/components'
import { t } from '../preferences'
import AgentReadiness from './agent/AgentReadiness.vue'
import ProjectSkill from './ProjectSkill.vue'
import { bound, choosing, diagnostics, project, selectedPage, recoveryNeeded, type SkillState, useHandoffCopy } from '../host'

defineEmits<{close:[]}>()
const mode = ref<'cli'|'mcp'>('cli')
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
const active = computed(() => project.value?.ready && !project.value.readOnly && !recoveryNeeded.value && selectedPage.value)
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
onUnmounted(clear)
watch([recoveryNeeded,choosing,mode,()=>project.value?.id,()=>project.value?.revision,
  ()=>project.value?.ready,()=>project.value?.readOnly,()=>selectedPage.value?.id],clear,{flush:'sync'})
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
const workflow = computed(() => !approved.value?'':[
  t('请只在当前项目核对连接。先用 tools/list 确认有 context，再调用 context，参数如下：','Verify this project only. Confirm context appears in tools/list, then call context with:'),
  JSON.stringify({workspaceDir:approved.value?.args[1],pageId:selectedPage.value?.id}),
  t('请返回 page、view 和 rows 供我核对。不要生成、修复或修改文件。','Return page, view and rows for comparison. Do not generate, fix or edit files.'),
].join('\n'))
// The native approval is the only source of paths. Check CLI presence separately.
// PowerShell treats typographic single quotation marks as string delimiters too.
function command(op:'context'|'review pull'|'binding status'|'check') {
  const config = cliGrant.value
  const id = selectedPage.value?.id
  if (!config || !id || !/^[a-z][a-z0-9-]*$/.test(id)) return ''
  const binary = config.command
  const folder = config.args[1]
  if (/[\u2018-\u201b]/.test(binary+folder)) return ''
  const quote = (s:string) => "'" + s.replaceAll("'","''") + "'"
  const cliPath = quote(binary)
  return '& ' + cliPath + ' ' + op + ' --workspace-dir ' + quote(folder) + ' --page ' + id + ' --json'
}
const bindingCommand=computed(()=>command('binding status'))
const commands=computed(()=>bindingCommand.value
  ? [command('context'),command('review pull'),bindingCommand.value,command('check')].join('\n') : '')
const probe = computed(() => command('context') || 'ui-manager context --page ' + selectedPage.value?.id + ' --json')
const handshake = computed(()=>{
  if(mode.value!=='cli' || !active.value || failure.value || pending.value)return ''
  const intro = commands.value
    ? t('在 PowerShell 中只运行下方命令。','Run only the command below in PowerShell. ')
    : t('确认项目根目录和 CLI 路径后，从根目录运行下方模板。无法确认时请先询问。','Confirm the project root and CLI path before running this template from that root. Ask if unsure. ')
  return intro + t('只读核对并返回 page、view 和 rows，不要修改文件。 ','Return page, view and rows without editing files. ')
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
    <AgentReadiness v-model="mode" :active="!!active" :found="found" :failed="failure==='dependency'"
      :verified="!!grant" :ready="mode==='cli'?!!commands:!!workflow" :skill="skill?.state" :parent="skill?.parent" />
    <p v-if="!active" data-agent-inactive>
      {{ project?.readOnly || recoveryNeeded ? t('请先恢复可编辑的项目。当前不能生成接入配置。','Recover an editable project before generating a configuration.')
        : t('先打开本地项目并完成初始化，再为该项目选择 CLI + Skill 或 MCP stdio。','Open and set up a local project first. Then choose CLI + Skill or MCP stdio for that project.') }}
    </p>
    <template v-else>
      <h3 class="step">{{mode==='cli' ? t('步骤 2 · 准备本机 CLI 和项目 Skill','Step 2 · Prepare the local CLI and project Skill') : t('步骤 2 · 准备项目配置','Step 2 · Prepare the project configuration')}}</h3>
      <template v-if="mode==='cli'">
        <ProjectSkill @change="clear" @state="skill=$event" />
        <h3>{{t('验证本机 CLI','Verify the local CLI')}}</h3>
      </template>
      <div class="authorization" ref="controls" :aria-busy="pending">
        <UiButton v-if="!grant" :data-load-cli="mode==='cli'?'':undefined" :data-load-mcp="mode==='mcp'?'':undefined" :disabled="pending" @click="reveal">
          {{ pending ? t('等待确认…','Awaiting confirmation…') : mode==='cli' ? t('生成完整路径命令','Get full-path commands') : t('生成项目配置','Generate project configuration') }}
        </UiButton>
        <UiButton v-else variant="secondary" data-hide-paths @click="hide">{{ t('隐藏本机路径','Hide local paths') }}</UiButton>
        <small>{{ t('仅在系统确认后显示本机路径。切换方式或页面需重新确认，不会安装 Skill 或修改客户端。','Show local paths only after approval. Changing method or page requires fresh approval. No Skill installation or client changes.') }}</small>
      </div>
      <p v-if="failure" data-path-error :role="failure==='cancelled'?'status':'alert'">{{ failureText }}</p>
      <section v-if="mode==='cli'">
        <h3 class="step">{{t('步骤 3 · 让 Agent 只读核对当前页','Step 3 · Ask the agent to verify this page without edits')}}</h3>
        <p v-if="!commands && handshake">{{t('安装版不设置 PATH。请将模板中的 ui-manager 换成已确认的程序路径。','Setup does not change PATH. Replace ui-manager with the confirmed executable path.')}}</p>
        <p v-if="!commands && !failure && !pending && found!==true">{{t('请先检查 CLI 安装文件并重新诊断，确认核验通过后再使用。','Check the installed CLI files and rerun workspace checks. Verify the CLI before using it.')}}</p>
        <div v-if="handshake" data-handoff="first">
          <code ref="firstLine" tabindex="-1">{{handshake}}<span data-agent-probe>{{probe}}</span></code>
          <UiButton data-copy-first @click="copyFirst">{{commands?t('复制首条指令（含本机路径）','Copy first instruction with local paths'):t('复制首条指令','Copy first instruction')}}</UiButton>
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
          <p>{{ t('先读取页面和批注。binding status 只核对此页已保存的源码绑定；最后的 check 还可能报告项目级问题。两者均不验证运行画面。','Read the page and notes first. Binding status checks only the saved source for this page. The final check may report project-wide issues. Neither verifies the running app.') }}</p>
          <pre data-project-cli>{{ commands }}</pre>
          <UiButton variant="secondary" @click="copy('cli')">{{t('复制含本机路径的命令','Copy commands with local paths')}}</UiButton>
        </template>
        <small>{{t('Playwright CLI 只用于浏览器验收，不是 UI-Manager 命令行或 MCP 服务。','Playwright CLI is for browser testing only. It is neither the UI-Manager CLI nor its MCP server.')}}</small>
      </section>
      <section v-else>
        <h3>{{t('仅在没有终端时：MCP stdio','Only without a terminal: MCP stdio')}}</h3>
        <p>{{t('注册后，Agent 可在本项目执行写入。build 会写入生成文件，刷新时还会更新锁；check(fix=true) 可修复源码，review_resolve 可关闭批注。桌面端不会逐次弹窗，请在客户端设置写入确认。','Once registered, the agent can write to this project. build writes generated files and can refresh the lock, check(fix=true) can edit sources, and review_resolve can close notes. Require confirmation in your client. The desktop app will not prompt for each tool call.')}}</p>
        <template v-if="approved">
          <p data-mcp-approved>{{ t('仅将下方内容合并到可信客户端的对应配置，不要覆盖整个文件。','Merge into the matching settings of a trusted client. Do not replace its whole configuration.') }}</p>
          <UiRadioGroup v-model="format" :options="formats" :label="t('配置格式','Format')" @update:model-value="copied=undefined" />
          <pre data-agent-settings>{{ config }}</pre>
          <UiButton variant="secondary" @click="copy('settings')">{{ t('复制项目配置','Copy project configuration') }}</UiButton>
        </template>
        <h3 class="step">{{t('步骤 3 · 让 Agent 只读核对当前页','Step 3 · Ask the agent to verify this page without edits')}}</h3>
        <p>{{t('在客户端重新加载服务，用 tools/list 查找 context。仅调用 context 核对页面，不要用写入测试连接。','Reload the server in your client and find context in tools/list. Verify the page using context only, not a write operation.')}}</p>
        <template v-if="approved">
          <pre data-agent-workflow>{{ workflow }}</pre>
          <UiButton variant="secondary" @click="copy('workflow')">{{ t('复制 MCP 工作流','Copy MCP workflow') }}</UiButton>
        </template>
      </section>
      <span role="status">{{ copied === 'manual' ? t('请选中上方内容手动复制。','Select the text above to copy manually.') :
        copied === 'settings' ? t('配置已复制。','Configuration copied.') :
          copied === 'workflow' ? t('MCP 工作流已复制。','MCP workflow copied.') :
          copied ? t('已复制含本机路径的命令。','Copied commands with local paths.') : '' }}</span>
    </template>
  </section>
</template>

<style scoped>
.copy-sample { min-inline-size:0; padding:clamp(.875rem,2vw,1.5rem); border:1px solid var(--rule); background:var(--paper);
  border-radius:var(--panel-radius); font-size:var(--ui-body); overflow-wrap:anywhere; margin-block-end:1rem }
.copy-sample h3 { font-size:.9375rem }
.copy-sample p { max-inline-size:80ch; margin-block:.5rem }
.copy-sample small { display:block; font-size:.8125rem; color:var(--ui-text-secondary) }
.copy-sample [data-handoff] code {display:block;user-select:all}
.copy-sample pre,.copy-sample [data-handoff] code { font:.8125rem/1.55 var(--ui-mono); white-space:pre-wrap; overflow-wrap:anywhere;
  max-block-size:18rem; overflow:auto; margin-block:.625rem; padding:.75rem; background:var(--wash); border-radius:var(--ui-control-radius) }
.copy-sample [data-agent-probe] {font-weight:600}
.step { margin-block:1rem .625rem; padding-block-start:.875rem; border-block-start:1px solid var(--rule); color:var(--ui-brand) }
.copy-sample > p:not([data-path-error]) { font-size:var(--small); color:var(--ui-text-secondary) }
.copy-sample pre { user-select: all }
.copy-sample .actions { margin-block: .75rem }
.authorization { display:flex; flex-wrap:wrap; gap:.625rem; margin-block:.875rem; align-items:center }
.authorization small { flex:1 1 18rem }
.copy-sample :deep(fieldset) { min-inline-size:0 }
.copy-sample :deep(button) { max-inline-size:100%; white-space:normal }
</style>
