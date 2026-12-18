<script setup lang="ts">
import { computed } from 'vue'
import { project, writing, type Client, type SkillState } from '../../host'
import { t } from '../../preferences'

const props = defineProps<{
  active:boolean; found?:boolean; failed:boolean; verified:boolean; ready:boolean; skill?:SkillState; parent?:boolean; busy:boolean
}>()
const mode = defineModel<'cli'|'mcp'>({required:true})
const client = defineModel<Client>('client',{required:true})
const cli = computed(()=>mode.value==='cli')
const program = computed(()=>props.verified || (!props.failed && props.found===true))
const prepared = computed(()=>cli.value ? client.value!=='manual' && props.skill==='exact' : props.verified)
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
    case 'conflict':return t('需核对','Needs review')
    default:return t('未检查','Not checked')
  }
})
</script>

<template>
  <header>
    <h1 id="agent-heading">{{ t('连接 Agent','Connect agent') }}</h1>
    <small v-if="active">{{ project?.name }}</small>
    <strong v-if="active" data-agent-progress role="status">{{t('本地准备','Local setup')}} {{count}}/3</strong>
  </header>
  <template v-if="active">
    <ol class="local-state" aria-live="polite">
      <li :class="{done:program}">
        <b>1</b>
        <div>{{t('选择工具','Choose tools')}}
          <small v-if="cli">CLI · <span data-agent-cli>{{programLabel}}</span></small>
          <small v-else>MCP · <span data-agent-mcp>{{programLabel}}</span></small>
        </div>
      </li>
      <li :class="{done:prepared}">
        <b>2</b>
        <div v-if="cli">{{t('准备 Skill','Prepare Skill')}}
          <small v-if="client==='manual'">{{t('手动配置','Manual setup')}}</small>
          <small v-else>{{parent?t('所选工作区','Selected workspace'):t('应用目录','App folder')}} · <span data-agent-skill>{{skillLabel}}</span></small>
        </div>
        <div v-else>{{t('选择格式','Choose format')}}
          <small data-agent-config>{{verified?t('已生成，未写入客户端','Generated, not applied'):t('未生成','Not generated')}}</small>
        </div>
      </li>
      <li :class="{done:ready}">
        <b>3</b>
        <div>{{cli?t('复制指令','Copy prompt'):t('复制配置','Copy config')}}
          <small data-agent-ready>{{cli
            ? ready?t('已生成含路径命令','Generated with paths'):t('待确认路径','Approve paths')
            : ready?t('已就绪可复制','Ready to copy'):t('待生成配置','Awaiting configuration')}}</small>
        </div>
      </li>
    </ol>
    <section class="step-card">
      <h2>{{t('1 · 选择接入方式与工具','1 · Choose a method and tool')}}</h2>
      <fieldset class="methods" :aria-label="t('接入方式','Connection method')">
        <label>
          <input type="radio" name="agent-method" v-model="mode" value="cli">
          <b>{{t('CLI + Skill（推荐）','CLI + Skill (recommended)')}}</b>
          <small>{{t('助手可以在终端运行命令。','Your assistant can run terminal commands.')}}</small>
        </label>
        <label>
          <input type="radio" name="agent-method" v-model="mode" value="mcp">
          <b>MCP stdio</b>
          <small>{{t('没有终端，用客户端调用工具。','Use client tools without a terminal.')}}</small>
        </label>
      </fieldset>
      <fieldset v-if="cli" class="clients" :disabled="busy || writing">
        <legend>{{t('编码助手','Coding assistant')}}</legend>
        <label><input type="radio" name="skill-client" v-model="client" value="codex"> Codex</label>
        <label><input type="radio" name="skill-client" v-model="client" value="dsh" aria-label="DeepSeek Harness (DSH)"> DSH</label>
        <label><input type="radio" name="skill-client" v-model="client" value="claude"> Claude Code</label>
        <label><input type="radio" name="skill-client" v-model="client" value="opencode"> OpenCode</label>
        <label><input type="radio" name="skill-client" v-model="client" value="manual">{{t('手动配置','Manual setup')}}</label>
      </fieldset>
      <p v-if="failed || found===false" role="alert">{{cli?'CLI':'MCP'}} · {{t('未找到程序或核验失败，请检查安装文件。','Program missing or unverified. Check your installation.')}}</p>
      <slot />
    </section>
  </template>
</template>

<style scoped>
header {display:flex;align-items:center;flex-wrap:wrap;gap:.5rem .875rem}
h1 {margin:0;font-size:clamp(var(--ui-heading), 2.1vw, 1.625rem)}
strong {margin-inline-start:auto;background:var(--ui-brand-subtle);color:var(--ui-brand);border-radius:2rem;padding:.25rem .75rem;font-size:.8125rem}
small,legend {font-size:.8125rem;font-weight:400;color:var(--ui-text-secondary);line-height:1.5}
ol {list-style:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:0;margin:0}
li {display:flex;align-items:center;gap:.625rem;font-weight:600;font-size:.9375rem}
li + li {border-inline-start:1px solid var(--rule);padding-inline-start:clamp(.5rem,3vw,3rem)}
li b {display:grid;place-items:center;flex:none;inline-size:2rem;aspect-ratio:1;border:1px solid var(--rule);border-radius:50%;color:var(--ui-brand);background:var(--paper)}
small {display:block}
.done b {background:var(--ui-brand);color:var(--ui-text-inverse)}
fieldset {margin:0;padding:0;border:0;min-inline-size:0}
.methods {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.625rem}
.methods label {display:grid;grid-template-columns:auto 1fr;align-content:start;gap:.25rem .5rem;padding:.75rem;border:1px solid var(--rule);border-radius:var(--ui-control-radius)}
label {cursor:pointer;font-size:.875rem}
input {margin:.2rem 0 0;accent-color:var(--ui-brand)}
label small {grid-column:2}
.methods label:hover {border-color:var(--ui-border-default)}
.methods label:has(:checked) {background:var(--ui-brand-subtle);border-color:var(--ui-brand)}
label:has(:focus-visible) {outline:2px solid var(--ui-brand);outline-offset:2px}
.clients {display:flex;flex-wrap:wrap;gap:0 1rem;margin-block-start:.875rem}
.clients label {display:flex;align-items:center;gap:.375rem;min-block-size:2.25rem}
.clients input {margin:0}
@media(max-width:40rem){
  header small {display:none}
  li {flex-direction:column;text-align:center;font-size:.8125rem;gap:.25rem}
  li + li {padding:0}
  li b {inline-size:1.5rem}
  li small {font-size:.75rem}
  .methods {grid-template-columns:1fr}
  .methods label {padding:.5rem}
  .clients {gap:0 .75rem}
}
</style>
