<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, ref, shallowRef, watch} from 'vue'
import {UiButton,UiBadge} from '@ui-manager/components'
import {native,project,pageId,selectedPage,choosing} from '../host'
import {t} from '../preferences'
import ToolIcon from './ToolIcon.vue'
import {connectionError,labels,names,request,usePort,usePreviewSession,validLink,type State,type Link,type Screen} from '../review/previewLink'

const props=defineProps<{viewport:string;slots:string[];editing:boolean}>()
const emit=defineEmits<{select:[name:string]}>()
const {port,portValid,portBlurred,portError}=usePort()
const panel=ref<HTMLDivElement>()
const portField=ref<HTMLInputElement>()
const link=shallowRef<Link>()
const state=ref<State|''>('')
const active=ref<'opening'|'loaded'|'mounted'|'closed'|'idle'>('idle')
const captured=shallowRef<{page:string;viewport:string;state:State|''}>()
const busy=ref(false)
const warning=ref('')
const suggestion=ref('')
const offered=computed(()=>link.value?.pages.find(page=>page.id===pageId.value))
const outdated=computed(()=>captured.value && (captured.value.page!==pageId.value ||
  captured.value.viewport!==props.viewport || captured.value.state!==state.value))
let generation=0
let latest=-1
const {schedule,stop,release}=usePreviewSession(read)
function pause(){
  generation++
  stop()
  busy.value=false
  latest=-1
  suggestion.value=''
}
function clear(){
  pause()
  link.value=undefined
  state.value=''
  active.value='idle'
  captured.value=undefined
}
function reset(){
  const id=link.value?.previewId
  clear()
  release(id)
}
onBeforeUnmount(reset)
watch(()=>project.value?.revision,()=>{
  if(link.value||busy.value){
    reset()
    warning.value=t('项目版本已变化，请重新连接。','Project changed. Connect again.')
  }
})
watch(pageId,()=>{state.value=''})
const viewKey=computed(()=>[pageId.value,props.viewport,state.value].join(':'))
watch(viewKey,()=>{suggestion.value=''})
function failed(error:unknown){
  const cancelled=String(error).includes('cancelled')
  warning.value=cancelled?t('连接已取消。','Connection cancelled.'):connectionError(error)
  if(!cancelled)reset()
}
async function connect(){
  if(!native || link.value || busy.value || choosing.value || !portValid.value)return
  const run=++generation
  busy.value=true
  warning.value=''
  try{
    const result=await request<Link>('connect',{port:+port.value})
    if(generation!==run){ release(result.previewId);return }
    if(!validLink(result,+port.value)){
      release(result.previewId)
      throw Error('INVALID_SESSION')
    }
    link.value=result
    await nextTick()
    if(run===generation)panel.value?.focus()
  }catch(error){if(run===generation)failed(error)}
  finally{if(run===generation)busy.value=false}
}
async function disconnect(){
  if(!link.value || busy.value || choosing.value)return
  pause()
  const run=generation
  busy.value=true
  try{
    const result=await request<{status:string}>('close',{previewId:link.value.previewId})
    if(run!==generation)return
    if(result.status!=='closed')throw Error('INVALID_SESSION')
    clear()
    warning.value=''
    await nextTick()
    portField.value?.focus()
  }catch{
    if(run!==generation)return
    clear()
    warning.value=t('无法确认预览窗口已关闭，请检查窗口。','Could not confirm closure. Check the preview window.')
  }finally{if(run===generation)busy.value=false}
}
function received(screen:Screen,run:number){
  if(run!==generation)return
  if(screen.status==='closed'){
    active.value='closed'
    suggestion.value=''
    captured.value=undefined
    return
  }
  if(screen.pageId!==captured.value?.page || !['opening','loaded','mounted'].includes(screen.status))throw Error('INVALID_SESSION')
  active.value=screen.status
  const selected=screen.selection
  if(screen.status==='mounted' && selected && Number.isSafeInteger(selected.seq) && selected.seq>latest){
    latest=selected.seq
    suggestion.value=!outdated.value && selected.slot && props.slots.includes(selected.slot)?selected.slot:''
    if(suggestion.value && !props.editing)emit('select',suggestion.value)
  }
  schedule(run)
}
async function read(run:number){
  if(run!==generation || !link.value)return
  try{
    received(await request<Screen>('read',{previewId:link.value.previewId}),run)
  }catch(error){if(run===generation)failed(error)}
}
async function open(){
  if(!link.value || busy.value || !offered.value || choosing.value || !['desktop','phone','tablet'].includes(props.viewport))return
  if(state.value && !offered.value.states.includes(state.value))return
  pause()
  const run=generation
  warning.value=''
  busy.value=true
  captured.value={page:pageId.value,viewport:props.viewport,state:state.value}
  try{
    const screen=await request<Screen>('open',{previewId:link.value.previewId,pageId:pageId.value,
      viewport:props.viewport,...(state.value?{state:state.value}:{})})
    received(screen,run)
  }catch(error){if(run===generation)failed(error)}
  finally{if(run===generation)busy.value=false}
}
</script>
<template>
  <section class="live" data-preview-panel :aria-label="t('本机实景预览','Local page preview')">
    <header>
      <strong>{{t('本机实景预览','Local page preview')}}</strong>
      <small>{{t('简报路径，非实测路由','Brief path, not a verified route')}} · <code>{{selectedPage?.route}}</code></small>
    </header>
    <p v-if="!native">{{t('请在桌面端连接已启动的本机项目。','Open the desktop app to connect to your running local project.')}}</p>
    <template v-else-if="!link">
      <form @submit.prevent="connect">
        <label>127.0.0.1 :
          <input ref="portField" v-model="port" data-preview-port inputmode="numeric" pattern="[1-9][0-9]{3,4}" :aria-label="t('Vite 端口','Vite port')" required :disabled="busy" autocomplete="off"
            :aria-invalid="portError || undefined" :aria-describedby="portError?'port-error port-hint':'port-hint'"
            @blur="portBlurred=true" @input="portBlurred=false;warning=''">
        </label>
        <UiButton type="submit" data-preview-connect :disabled="busy || choosing || !portValid">
          <ToolIcon name="connect"/>{{ t('连接项目','Connect') }}
        </UiButton>
      </form>
      <p v-if="portError" id="port-error" data-preview-port-error role="alert">{{t('请输入 1024 至 65535 的端口号，不含前导零、空格或其他字符。','Enter a port from 1024 to 65535, without leading zeros, spaces or other characters.')}}</p>
      <p id="port-hint">{{t('先在受信任副本中启动 Vite（如 npm run dev，常见端口 5173）并启用预览适配器。填写实际端口（1024–65535），确认后核对项目版本。仅生成布局或绑定源码不等于实景已运行。','Start Vite with the preview adapter in a trusted copy (e.g. npm run dev, often on port 5173). Enter the actual port (1024–65535) to verify the project revision. Generated layouts and source bindings do not verify the running app.')}}</p>
    </template>
    <template v-else>
      <div ref="panel" class="row" tabindex="-1">
        <UiBadge tone="success">{{t('已连接','Connected')}}</UiBadge><code>127.0.0.1:{{link.port}}</code>
        <UiButton variant="quiet" data-preview-disconnect :disabled="busy || choosing" @click="disconnect">{{t('断开连接','Disconnect')}}</UiButton>
      </div>
      <div class="row" v-if="offered">
        <select v-model="state" :aria-label="t('预览数据状态','Preview data state')" data-preview-state :disabled="busy || !offered.states.length">
          <option value="">{{t('项目默认','Project default')}}</option>
          <option v-for="item in offered.states" :key="item" :value="item">{{names[item]}}</option>
        </select>
        <UiButton data-preview-open :disabled="busy || choosing" @click="open"><ToolIcon name="play"/>{{t('在独立窗口打开','Open separate window')}}</UiButton>
      </div>
      <p v-if="!offered">{{t('该页面未开放实景预览。','Preview is not enabled for this page.')}}</p>
      <p v-else-if="!offered.states.length">{{t('此页只提供默认数据，不支持状态模拟。','No alternate data states on this page.')}}</p>
      <p role="status" data-preview-status>{{labels[active]}}<template v-if="outdated"> · {{t('当前选择已改变，请重新打开。','Selection changed. Reopen the preview.')}}</template></p>
      <button type="button" v-if="suggestion && !outdated && slots.includes(suggestion)" data-preview-selection @click="emit('select',suggestion)">
        {{t('定位到区块','Select section')}} · {{suggestion}}
      </button>
    </template>
    <p role="alert" v-if="warning">{{warning}}</p>
    <details>
      <summary>{{t('预览与微调限制','Preview limitations')}}</summary>
      <p>{{t('只连接受信任的本机副本。打开实景会运行该副本的页面代码。请使用脱敏数据。Vuelume 未接入，不能在此微调。','Connect only to a trusted local copy. Preview runs its page code. Use sanitized data. Vuelume editing is not connected.')}}</p>
    </details>
  </section>
</template>
<style scoped>
.live {display:grid;gap:.55rem;min-inline-size:0;border-top:1px solid var(--rule);padding-block-start:1rem}
.live :is(header,form,.row,label) {display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;min-width:0}
.live small {color:var(--ui-text-secondary);overflow-wrap:anywhere}
.live label,.live code {font-size:.875rem}
.live input,.live select {min-block-size:2.5rem;max-inline-size:100%;color:var(--ui-text-primary);background:var(--ui-bg-surface);border:1px solid var(--ui-border-default);border-radius:var(--ui-control-radius);padding:.35rem .55rem}
.live input {inline-size:7rem;font-variant-numeric:tabular-nums}
.live input[aria-invalid=true] {border-color:var(--ui-danger)}
.live p,.live details {font-size:.8125rem;color:var(--ui-text-secondary);margin:0;overflow-wrap:anywhere}
.live summary {cursor:pointer}
.live p[role=alert] {color:var(--ui-danger)}
.live [data-preview-selection] {text-align:start;justify-self:start;overflow-wrap:anywhere;padding:.45rem .65rem;background:var(--accent-wash);color:var(--ui-brand);border:0;border-radius:var(--ui-control-radius)}
</style>
