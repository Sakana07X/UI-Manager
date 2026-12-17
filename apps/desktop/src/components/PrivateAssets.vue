<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {UiBadge,UiButton} from '@ui-manager/components'
import ToolIcon from './ToolIcon.vue'
import {privateSelection} from '../library/kit/useDesignKit'
import {native, project, writing, choosing, dirty} from '../host'
import {t} from '../preferences'
import {cleanupNote,explain,intake,target,type BatchReceipt,type Entry,type Library,type Result,type Scope} from '../assetBridge'
import SourceIntake from './SourceIntake.vue'

const scope=ref<Scope>(project.value?.ready && !project.value.readOnly?'project':'global')
const list=ref<Library>()
const loading=ref(false)
const importing=ref(false)
const fromGlobal=ref<Entry>()
const receipt=ref('')
function admitted(item:Result){
  receipt.value=(item.status==='committed'?t('已收录：','Added: '):t('已存在：','Already present: '))+item.id+cleanupNote(item)
  importing.value=false
  fromGlobal.value=undefined
  void refresh()
}
function batchAdmitted(result:BatchReceipt){
  receipt.value=t('已收录 ','Added ')+result.added.length+t(' 项。',' items.')
  if(result.failed.length)receipt.value+=t(' 未确认写入：',' Write unconfirmed: ')+result.failed.map(label).join(', ')
  receipt.value+=cleanupNote(result)
  importing.value=false
  void refresh()
}
function reviewCopy(item:Entry){
  if (!item.copyable || item.scope!=='global' || !project.value?.ready || project.value.readOnly || dirty.value || writing.value || choosing.value) return
  scope.value='project'
  fromGlobal.value=item
  importing.value=true
}
function toggle(){
  receipt.value=''
  fromGlobal.value=undefined
  importing.value=!importing.value
}
const error=ref('')
const search=ref('')
function label(value:string){
  return /[\\/]/.test(value) ? '—' : value
}
const shown=computed(()=>list.value?.items.filter(entry=>[entry.id,entry.author,entry.kind].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())) ?? [])
let revision=0
async function refresh(){
  const run=++revision
  list.value=undefined
  error.value=''
  loading.value=true
  try {
    if(!native)return
    const response=await intake<Library>('intake_list',target(scope.value))
    if(run!==revision)return
    if(!Array.isArray(response.items)||response.items.some(entry=>entry.scope!==scope.value ||
      /[\\/]/.test(entry.id+entry.kind+entry.license+entry.sha256)))throw Error('Invalid list')
    list.value={...response,items:response.items.map(entry=>({
      ...entry,author:privateSelection(entry).sourceName,version:entry.version && label(entry.version),
    }))}
  }catch(reason){if(run===revision)error.value=explain(reason)}
  finally{if(run===revision)loading.value=false}
}
watch([scope,()=>project.value?.id],([current],[previous])=>{
  importing.value=false
  fromGlobal.value=undefined
  receipt.value=''
  search.value=''
  if(scope.value==='project' && (!project.value?.ready || project.value.readOnly)){scope.value='global';return}
  if(current==='global' && previous==='global')return
  void refresh()
},{immediate:true,flush:'sync'})
onBeforeUnmount(()=>{revision++})
</script>
<template>
  <section class="private-assets" data-private-assets>
    <section class="guide">
      <div class="bar">
        <h3>{{t('本地文件与文件夹','Local files and folders')}}</h3>
        <UiBadge :tone="importing?'brand':'neutral'">{{importing?t('预审中','In review'):t('仅本机处理','Local only')}}</UiBadge>
      </div>
      <p>{{t('填写署名与许可，再选择单个文件、多个文件或文件夹。每批最多 20 个文件，共 10 MiB。','Enter attribution and permission, then choose one file, multiple files or a folder. Up to 20 files and 10 MiB per batch.')}}</p>
      <p>{{t('预审只显示文件名。确认前可随时取消，不写入素材库。','Review shows file names only. Cancel before confirmation to leave the library unchanged.')}}</p>
    </section>
    <div v-if="!native" class="empty">
      <ToolIcon name="folder" size="2rem" />
      <h3>{{t('请在桌面应用中打开私有库','Open the private library in the desktop app')}}</h3>
      <p>{{t('浏览器无法读取本机素材。你仍可在本页查阅公开来源与许可。','Web preview cannot read private files. Public sources and licenses remain available here.')}}</p>
    </div>
    <template v-else>
      <label>{{t('存放位置','Destination')}}
        <select v-model="scope" data-intake-scope :disabled="writing">
          <option value="global">{{t('全局私有库 · 仅本机','Global private library · local only')}}</option>
          <option value="project" :disabled="!project?.ready || project.readOnly">{{project?.ready ? t('当前项目 · ','Current project · ')+project.name : t('先打开项目','Open a project first')}}</option>
        </select>
      </label>
      <p v-if="scope==='project'">{{t('写入当前项目的 .ui-manager/overrides/。与团队共享前，需确认分发权限。','Stored under .ui-manager/overrides/ in this project. Verify redistribution rights before sharing.')}}</p>
      <p v-else>{{t('保存在本机 user-registry/，不写入项目。其他设备不会自动获得这些资产。','Stored in user-registry/ on this device, not in project files. Other devices do not receive these assets.')}}</p>
      <UiButton class="start" data-import-source :aria-expanded="importing" :disabled="writing" @click="toggle">
        <ToolIcon :name="importing?'close':'plus'" />
        {{importing?t('收起并取消暂存','Close and cancel staging'):t('导入本地素材','Import local assets')}}
      </UiButton>
      <SourceIntake v-if="importing" :key="scope" :scope="scope" :from-global="fromGlobal" @admitted="admitted" @batch-admitted="batchAdmitted"/>
      <p role="status" v-if="receipt">{{receipt}}</p>
      <div v-if="!importing" class="bar inventory">
        <h3>{{t('已收录私有素材','Imported private assets')}} <UiBadge v-if="list">{{list.items.length}}{{list.truncated?'+':''}}</UiBadge></h3>
        <UiButton variant="quiet" :disabled="loading || writing" @click="refresh"><ToolIcon name="refresh" />{{t('刷新清单','Refresh list')}}</UiButton>
      </div>
      <p v-if="loading" role="status">{{t('读取中…','Reading…')}}</p>
      <p v-else-if="error" role="alert">{{error}}</p>
      <template v-else-if="list && !importing">
        <input v-if="list.items.length" type="search" v-model="search" :aria-label="t('筛选已收录资产','Filter imported assets')" :placeholder="t('按名称、类型或作者搜索','Search name, type or author')">
        <div v-if="!shown.length" class="empty">
          <ToolIcon :name="search?'search':'library'" size="2rem" />
          <h3>{{search?t('没有匹配的素材','No matching assets'):t('这里尚未收录素材','No assets imported here yet')}}</h3>
          <p>{{search?t('请尝试其他名称、类型或作者。','Try another name, type or author.'):t('从上方导入素材，确认收录后即可在这里查找并核对许可。','Import assets above to find them here and review their licenses.')}}</p>
        </div>
        <details v-for="item in shown" :key="item.path" :data-asset="item.id">
          <summary><strong>{{item.id}}</strong> · {{item.kind}} · {{item.license}}</summary>
          <p>{{item.author}} {{item.version}}</p>
          <p>SHA-256 · {{item.sha256}}</p>
          <template v-if="item.copyable && item.scope==='global'">
            <p v-if="project?.readOnly">{{t('项目只读。','This project is read-only.')}}</p><p v-else-if="!project?.ready">{{t('请先打开项目，再将独立资产复制到项目库。','Open a project to copy this standalone asset into its library.')}}</p>
            <p v-else-if="dirty">{{t('请先同步或放弃编排草稿。','Sync or discard your Studio draft first.')}}</p>
            <UiButton v-else variant="secondary" data-review-copy :disabled="writing || choosing || importing" @click="reviewCopy(item)">
              {{t('预审复制到项目','Review copy to project')}} · {{project.name}}
            </UiButton>
          </template>
        </details>
        <p v-if="list.truncated">{{t('仅显示部分条目。','Only part of the library is shown.')}}</p>
      </template>
    </template>
  </section>
</template>
<style scoped>
.private-assets { display:flex; flex-direction:column; gap:.875rem; min-block-size:0; font-size:var(--ui-body); overflow-wrap:anywhere }
.private-assets > * { flex:none; min-inline-size:0 }
.guide,.empty { display:grid; gap:.5rem; padding:var(--ui-gap); border-radius:var(--ui-control-radius); background:var(--ui-bg-subtle) }
.empty { flex:1; place-items:center; align-content:center; text-align:center; min-block-size:10rem; background:var(--ui-bg-canvas) }
.empty p { max-inline-size:32em }
.empty .tool-icon { color:var(--ui-brand) }
h3 { font-size:var(--ui-body) }
.start { align-self:flex-start }
.inventory { border-block-start:1px solid var(--ui-border-subtle); margin-top:.5rem; padding-top:1rem }
.private-assets p { color:var(--ui-text-secondary); margin:0 }
.private-assets label { display:grid; gap:.25rem; font-weight:550 }
.private-assets :is(select,input[type=search]) { inline-size:100%; padding:.45rem .6rem; border-radius:.4rem; border:1px solid var(--ui-border-default); background:var(--ui-bg-surface) }
.private-assets summary { padding-block:.5rem; border-block-start:1px solid var(--ui-border-subtle) }
.private-assets p[role=alert] {color:var(--ui-danger)}
@media (min-width:1024px) {
  .private-assets { position:relative; overflow:auto; scrollbar-width:thin; padding:.25rem .625rem .25rem .25rem }
}
</style>
