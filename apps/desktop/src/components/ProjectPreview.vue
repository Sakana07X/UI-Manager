<script setup lang="ts">
import {computed, ref, watch} from 'vue'
import {UiButton,UiBadge} from '@ui-manager/components'
import {native,selectedPage,choosing} from '../host'
import {t} from '../preferences'
import ToolIcon from './ToolIcon.vue'
import {labels,names} from '../review/previewLink'
import {useSharedPreview} from '../review/useSharedPreview'

const props=defineProps<{viewport:string;slots:string[];editing:boolean;compact?:boolean}>()
const emit=defineEmits<{select:[name:string]}>()
const {port,portValid,portBlurred,portError,link,state,active,busy,warning,suggestion:selection,
  offered,outdated,connect,disconnect,open}=useSharedPreview()
const panel=ref<HTMLDivElement>()
const portField=ref<HTMLInputElement>()
const suggestion=computed(()=>selection.value?.slot)
function editingInStudio(){
  return props.compact && document.hasFocus() &&
    document.activeElement?.matches('input,textarea,select,[contenteditable=true],dialog *')
}
watch(selection,()=>{
  const slot=suggestion.value
  if(editingInStudio())return
  if(panel.value?.isConnected && !props.editing && !outdated.value && slot && props.slots.includes(slot))emit('select',slot)
})
watch(link,(value,previous)=>{
  if(warning.value)return
  if(value)panel.value?.focus()
  else if(previous)portField.value?.focus()
},{flush:'post'})
</script>
<template>
  <section class="live" :class="{compact}" data-preview-panel :aria-label="t('本机实景预览','Local page preview')">
    <header v-if="!compact">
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
        <UiButton data-preview-open :disabled="busy || choosing" @click="open(viewport)"><ToolIcon name="play"/>{{t('在独立窗口打开','Open separate window')}}</UiButton>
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
.live.compact {border:0;padding-block-start:.5rem}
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
