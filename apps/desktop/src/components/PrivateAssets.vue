<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {UiButton} from '@ui-manager/components'
import {native, project, writing, choosing, dirty} from '../host'
import {t} from '../preferences'
import {explain,intake,target,type BatchReceipt,type Entry,type Library,type Result,type Scope} from '../assetBridge'
import SourceIntake from './SourceIntake.vue'

const scope=ref<Scope>(project.value?.ready && !project.value.readOnly?'project':'global')
const list=ref<Library>()
const loading=ref(false)
const importing=ref(false)
const fromGlobal=ref<Entry>()
const receipt=ref('')
function admitted(item:Result){
  receipt.value=(item.status==='committed'?t('已收录：','Added: '):t('已存在：','Already present: '))+item.id
  importing.value=false
  fromGlobal.value=undefined
  void refresh()
}
function batchAdmitted(result:BatchReceipt){
  receipt.value=t('已收录 ','Added ')+result.added.length+t(' 项。',' items.')
  if(result.failed.length)receipt.value+=t(' 未写入：',' Failed: ')+result.failed.join(', ')
  if(!result.cleanup)receipt.value+=t(' 部分暂存未清理。',' Some staged items remain.')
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
    if(!Array.isArray(response.items)||response.items.some(entry=>entry.scope!==scope.value))throw Error('Invalid list')
    list.value=response
  }catch(reason){if(run===revision)error.value=explain(reason)}
  finally{if(run===revision)loading.value=false}
}
watch([scope,()=>project.value?.id],()=>{
  importing.value=false
  fromGlobal.value=undefined
  receipt.value=''
  search.value=''
  if(scope.value==='project' && (!project.value?.ready || project.value.readOnly)){scope.value='global';return}
  void refresh()
},{immediate:true,flush:'sync'})
onBeforeUnmount(()=>{revision++})
</script>
<template>
  <section class="private-assets" data-private-assets>
    <h3>{{t('本地私有资产','Private assets')}}</h3>
    <p v-if="!native">{{t('请在桌面应用中选择本地文件。浏览器无法访问私有库。','Open the desktop application to access private files.')}}</p>
    <template v-else>
      <label>{{t('存放位置','Destination')}}
        <select v-model="scope" data-intake-scope :disabled="writing">
          <option value="global">{{t('全局私有库 · 仅本机','Global private library · local only')}}</option>
          <option value="project" :disabled="!project?.ready || project.readOnly">{{project?.ready ? t('当前项目 · ','Current project · ')+project.name : t('先打开项目','Open a project first')}}</option>
        </select>
      </label>
      <p v-if="scope==='project'">{{t('写入当前项目的 .ui-manager/overrides/。与团队共享前，需确认分发权限。','Stored under .ui-manager/overrides/ in this project. Verify redistribution rights before sharing.')}}</p>
      <p v-else>{{t('保存在本机 user-registry/，不写入项目。其他设备不会自动获得这些资产。','Stored in user-registry/ on this device, not in project files. Other devices do not receive these assets.')}}</p>
      <div class="actions">
        <UiButton data-import-source :disabled="writing" @click="toggle">
          {{importing?t('收起并取消暂存','Close and cancel staging'):t('导入本地资产','Import a local asset')}}
        </UiButton>
        <UiButton variant="quiet" :disabled="loading || writing" @click="refresh">{{t('刷新清单','Refresh list')}}</UiButton>
      </div>
      <SourceIntake v-if="importing" :key="scope" :scope="scope" :from-global="fromGlobal" @admitted="admitted" @batch-admitted="batchAdmitted"/>
      <p role="status" v-if="receipt">{{receipt}}</p>
      <p v-if="loading" role="status">{{t('读取中…','Reading…')}}</p>
      <p v-else-if="error" role="alert">{{error}}</p>
      <template v-else-if="list && !importing">
        <input v-if="list.items.length" type="search" v-model="search" :aria-label="t('筛选已收录资产','Filter imported assets')" :placeholder="t('按名称、类型或作者搜索','Search name, type or author')">
        <p v-if="!shown.length">{{search?t('没有匹配的资产。','No matching assets.'):t('这里尚未收录资产。','No assets imported here yet.')}}</p>
        <details v-for="item in shown" :key="item.path" :data-asset="item.id">
          <summary>{{item.id}} · {{item.kind}}</summary>
          <p>{{item.author}} · {{item.license}} {{item.version}}</p>
          <code>{{item.path}}</code>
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
.private-assets { display:grid; gap:.75rem; font-size:.8125rem; min-inline-size:0; overflow-wrap:anywhere }
.private-assets p { color:var(--ui-text-secondary); margin:0 }
.private-assets label { display:grid; gap:.25rem; font-weight:550 }
.private-assets :is(select,input[type=search]) { inline-size:100%; padding:.45rem .6rem; border-radius:.4rem; border:1px solid var(--ui-border-default); background:var(--ui-bg-surface) }
.private-assets summary { padding-block:.4rem; border-block-start:1px solid var(--ui-border-subtle) }
.private-assets p[role=alert] {color:var(--ui-danger)}
</style>
