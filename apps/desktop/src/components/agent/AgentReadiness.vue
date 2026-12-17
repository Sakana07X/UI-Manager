<script setup lang="ts">
import { computed } from 'vue'
import { project, selectedPage, skillClient, type SkillState } from '../../host'
import { t } from '../../preferences'

const props = defineProps<{
  active:boolean; found?:boolean; failed:boolean; verified:boolean; ready:boolean; skill?:SkillState; parent?:boolean
}>()
const mode = defineModel<'cli'|'mcp'>({required:true})
const cli = computed(()=>mode.value==='cli')
const program = computed(()=>props.verified || (!props.failed && props.found===true))
const prepared = computed(()=>cli.value ? props.skill==='exact' : props.verified)
const count = computed(()=>[program.value,prepared.value,props.ready].filter(Boolean).length)
const programLabel = computed(()=>{
  if(props.verified)return t('程序已核验','Executable verified')
  if(props.failed || props.found===false)return cli.value
    ? t('未找到或核验失败','Missing or verification failed') : t('核验未通过','Verification failed')
  return props.found===true ? t('已找到程序','Program found') : t('未确认','Not checked')
})
const skillLabel = computed(()=>{
  switch(props.skill){
    case 'exact':return t('已安装','Installed')
    case 'new':return t('未安装','Not installed')
    case 'conflict':return t('有差异','Differences found')
    default:return t('未检查','Not checked')
  }
})
const next = computed(()=>{
  if(!program.value)return t('检查本机程序并重新诊断','Check the local program and run diagnostics again')
  if(!cli.value)return props.ready ? t('复制配置并核对工作流','Copy the config and verify the workflow')
    : t('生成项目配置','Generate the project configuration')
  if(!prepared.value)return t('预览并核对项目 Skill','Preview and check the project Skill')
  return props.ready ? t('复制首条指令给 Agent','Copy the first instruction for your agent')
    : t('确认路径，生成本页命令','Approve paths to generate the page command')
})
</script>

<template>
  <header>
    <h1 id="agent-heading">{{ t('连接 Agent','Connect agent') }}
      <small v-if="active">{{project?.name}} / {{selectedPage?.id}}</small>
    </h1>
    <strong v-if="active" data-agent-progress role="status">{{t('本地准备','Local setup')}} {{count}}/3</strong>
    <span data-agent-external="unverified">{{t('外部客户端未验证','External client unverified')}}</span>
  </header>
  <template v-if="active">
    <dl class="local-state" aria-live="polite">
      <div :class="{done:program}">
        <dt>{{cli?t('本机 CLI','Local CLI'):t('本机 MCP','Local MCP')}}</dt>
        <dd v-if="cli" data-agent-cli>{{programLabel}}</dd>
        <dd v-else data-agent-mcp>{{programLabel}}</dd>
      </div>
      <div :class="{done:prepared}">
        <template v-if="cli">
          <dt>{{skillClient==='codex'?'Codex':'DSH'}} Skill · {{parent?t('所选工作区','Selected workspace'):t('应用目录','App folder')}}</dt>
          <dd data-agent-skill>{{skillLabel}}</dd>
        </template>
        <template v-else>
          <dt>{{t('MCP 项目配置','MCP project config')}}</dt>
          <dd data-agent-config>{{verified?t('已生成，未写入客户端','Generated, not applied'):t('未生成','Not generated')}}</dd>
        </template>
      </div>
      <div :class="{done:ready}">
        <dt>{{cli?t('本页验证命令','Page command'):t('只读核对工作流','Read-only workflow')}}</dt>
        <dd data-agent-ready>{{cli
          ? ready?t('已生成含路径命令','Generated with paths'):t('手动模板待确认','Manual template pending approval')
          : ready?t('已就绪可复制','Ready to copy'):t('待生成配置','Awaiting configuration')}}</dd>
      </div>
    </dl>
    <p>{{t('下一步','Next')}} · {{next}}</p>
    <fieldset>
      <legend>{{t('步骤 1 · 选择接入方式','Step 1 · Choose a method')}}</legend>
      <small>{{t('二选一，不要同时启用。','Choose one. Do not enable both.')}}</small>
      <div class="methods">
        <label>
          <input type="radio" name="agent-method" v-model="mode" value="cli">
          <b>{{t('CLI + Skill（推荐）','CLI + Skill (recommended)')}}</b>
          <small>{{t('Agent 能使用终端。用 UI-Manager CLI + Skill 读取项目，按步骤执行检查。','For agents with a terminal. Use UI-Manager CLI + Skill to read the project and run guided checks.')}}</small>
        </label>
        <label>
          <input type="radio" name="agent-method" v-model="mode" value="mcp">
          <b>{{t('MCP stdio（无终端）','MCP stdio (no terminal)')}}</b>
          <small>{{t('Agent 没有终端。将本项目配置合并到可信客户端，再调用 context。','For agents without a terminal. Merge project settings into a trusted client, then call context.')}}</small>
        </label>
      </div>
    </fieldset>
  </template>
</template>

<style scoped>
header {display:flex;align-items:center;flex-wrap:wrap;gap:.5rem}
h1 {display:flex;align-items:baseline;flex-wrap:wrap;gap:.25rem .75rem;margin:0 auto 0 0;font-size:clamp(var(--ui-heading), 2.1vw, 1.625rem)}
small,header span,dt,p {font-size:.8125rem;font-weight:400;color:var(--ui-text-secondary);line-height:1.5}
header span,strong {border:1px solid var(--rule);border-radius:2rem;padding:.2rem .625rem;font-size:.8125rem;line-height:1.5}
strong {background:var(--ui-brand-subtle);border-color:transparent;color:var(--ui-brand)}
dl,.methods {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.625rem;margin:.875rem 0 0}
dl div {padding:.625rem .875rem;background:var(--ui-bg-canvas);border-radius:var(--ui-control-radius)}
dd {margin:.15rem 0 0;font-size:.875rem;font-weight:600}
.done dd {color:var(--ui-success)}
.done dd::before {content:"✓ ";font-weight:700}
p {margin:.5rem 0 .875rem}
fieldset {margin:0;padding:0;border:0;min-inline-size:0}
legend {padding:0;color:var(--ui-brand);font-size:.9375rem;font-weight:650}
.methods {grid-template-columns:repeat(2,minmax(0,1fr));margin-block-start:.5rem}
label {display:grid;grid-template-columns:auto 1fr;align-content:start;gap:.25rem .625rem;padding:.75rem;border:1px solid var(--rule);border-radius:var(--ui-control-radius);cursor:pointer}
input {margin:.2rem 0 0;accent-color:var(--ui-brand)}
label small {grid-column:2}
label:hover {border-color:var(--ui-border-default)}
label:has(:checked) {background:var(--ui-brand-subtle);border-color:var(--ui-brand)}
label:has(:focus-visible) {outline:2px solid var(--ui-brand);outline-offset:2px}
@media(max-width:40rem){
  h1 {inline-size:100%}
  dl,.methods {grid-template-columns:1fr;gap:.375rem}
  dl div {display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.25rem;padding:.5rem .625rem}
  dd {margin:0}
}
</style>
