<script setup lang="ts">
import {computed,ref,shallowRef,watch} from 'vue'
import {UiBadge,UiButton} from '@ui-manager/components'
import {intake,libraryRevision,target,type Entry,type Library,type Scope} from '../../assetBridge'
import {choosing,native,project} from '../../host'
import {lang,t} from '../../preferences'
import {privateLabel,privateSelection,privateWarning,useDesignKit} from './useDesignKit'

defineEmits<{open:[]}>()
const kit=useDesignKit()
const rows=shallowRef<Entry[]>([])
const query=ref('')
const scope=ref('')
const kind=ref('')
const license=ref('')
const busy=ref(false)
const failed=ref(false)
const truncated=ref(false)
const projectReady=computed(()=>project.value?.ready && !project.value.readOnly && !choosing.value)
const kinds=computed(()=>[...new Set(rows.value.map(row=>row.kind))].sort())
const licenses=computed(()=>[...new Set(rows.value.map(row=>row.license))].sort())
const filtered=computed(()=>{
  const term=query.value.trim().toLowerCase()
  return rows.value.filter(row=>(!scope.value || row.scope===scope.value) &&
    (!kind.value || row.kind===kind.value) && (!license.value || row.license===license.value) &&
    [row.id,row.kind,row.author,row.license,row.scope].join(' ').toLowerCase().includes(term))
    .map(row=>({row,item:privateSelection(row)}))
})
function reset(){
  query.value=scope.value=kind.value=license.value=''
}
async function load(area:Scope) {
  const result=await intake<Library>('intake_list',target(area))
  if(!Array.isArray(result.items) || result.items.some(row=>row.scope!==area)) throw Error('INVALID_SCOPE')
  return result
}
watch([projectReady,libraryRevision],async (_,__,onCleanup)=>{
  if(!native)return
  if(!projectReady.value && scope.value==='project')scope.value=''
  let active=true
  onCleanup(()=>{active=false})
  busy.value=true
  failed.value=truncated.value=false
  rows.value=[]
  const requests=[load('global')]
  if(projectReady.value)requests.unshift(load('project'))
  const results=await Promise.allSettled(requests)
  if(!active)return
  rows.value=results.flatMap(result=>result.status==='fulfilled'?result.value.items:[])
  failed.value=results.some(result=>result.status==='rejected')
  truncated.value=results.some(result=>result.status==='fulfilled' && result.value.truncated)
  busy.value=false
},{immediate:true})

function relativePath(row:Entry) {
  const prefix=row.scope==='global'?'user-registry/':'.ui-manager/overrides/'
  const tail=row.path?.slice(prefix.length)
  return row.path?.startsWith(prefix) && tail.split('/').every(part=>/^[a-z0-9][a-z0-9.-]*$/i.test(part))
    ? row.path : '—'
}
</script>

<template>
  <section data-private-library :aria-busy="busy">
    <header>
      <div>
        <h2>{{t('本地私有','Local private')}}</h2>
        <p>{{native?privateWarning[lang]:t('请在桌面应用中查看和导入私有资产。','View and import private assets in the desktop app.')}}</p>
      </div>
      <UiButton v-if="native" data-private-import aria-haspopup="dialog" @click="$emit('open')">{{t('导入本地资产','Import local assets')}}</UiButton>
    </header>
    <template v-if="native">
      <div class="filters">
        <input type="search" v-model="query" data-private-query :aria-label="t('搜索私有资产','Search private assets')"
          :placeholder="t('搜索名称、类型、作者或许可','Name, type, author or license')">
        <select v-model="scope" data-private-scope :aria-label="t('作用域','Scope')">
          <option value="">{{t('全部范围','All scopes')}}</option>
          <option value="project" :disabled="!projectReady">{{t('当前项目','Project')}}</option>
          <option value="global">{{t('全局','Global')}}</option>
        </select>
        <select v-model="kind" data-private-kind :aria-label="t('类型','Type')">
          <option value="">{{t('全部类型','All types')}}</option>
          <option v-for="value in kinds" :key="value">{{value}}</option>
        </select>
        <select v-model="license" data-private-license :aria-label="t('许可','License')">
          <option value="">{{t('全部许可','All licenses')}}</option>
          <option v-for="value in licenses" :key="value">{{value}}</option>
        </select>
      </div>
      <div class="count">
        <span role="status">{{busy?t('读取中…','Loading…'):filtered.length+t(' 项资产',' assets')}}</span>
        <UiButton v-if="query || scope || kind || license" variant="quiet" @click="reset">{{t('清除筛选','Clear filters')}}</UiButton>
      </div>
      <p v-if="failed" role="alert">{{t('部分私有库无法读取。请核对项目和本机存储。','Some libraries are unavailable. Check project and local storage.')}}</p>
      <p v-if="truncated">{{t('仅显示部分条目。','Only part of the library is shown.')}}</p>
      <p v-if="!busy && !filtered.length && !failed" class="empty">{{rows.length?t('没有匹配的资产。','No matches.'):t('还没有私有资产。','No private assets yet.')}}</p>
      <article v-for="{row,item} in filtered" :key="item.id" :data-private-item="row.id">
        <div>
          <h3>{{row.id}} <UiBadge>{{row.kind}}</UiBadge></h3>
          <p>{{privateLabel(item,lang)}} · {{item.sourceName}} · {{row.license}}</p>
          <code>{{relativePath(row)}}</code>
          <code>SHA-256 · {{row.sha256}}</code>
        </div>
        <UiButton :variant="kit.has(item.id)?'quiet':'secondary'" :aria-pressed="kit.has(item.id)"
          :data-private-kit="item.id" @click="kit.toggle(item)">
          {{kit.has(item.id)?t('移出托盘','Remove from kit'):t('加入托盘','Add to kit')}}
        </UiButton>
      </article>
    </template>
  </section>
</template>

<style scoped>
header,article,.count { display:flex; align-items:center; justify-content:space-between; gap:.65rem; flex-wrap:wrap }
header,article { padding-block:1rem }
h2 { font-size:1.1rem }
h3 { font-size:.975rem; margin:0 }
p,.count,code { margin:.25rem 0 0; color:var(--ui-text-secondary); font-size:.825rem }
.filters { display:grid; grid-template-columns:minmax(12rem,2fr) repeat(3,minmax(0,1fr)); gap:.5rem }
.filters>* { min-width:0; padding:.55rem; border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); background:var(--ui-bg-surface); color:inherit }
.count { min-height:2.7rem }
.empty { text-align:center; padding-block:2rem }
article { border-block-start:1px solid var(--rule); overflow-wrap:anywhere }
article>div { flex:1 1 20rem; min-inline-size:0 }
code { display:block; font:.75rem/1.5 var(--ui-mono) }
@container (width < 43rem) {
  .filters { grid-template-columns:repeat(3,minmax(0,1fr)) }
  input { grid-column:1/-1 }
}
@container (width < 26rem) {
  .filters { grid-template-columns:repeat(2,minmax(0,1fr)) }
  [data-private-license] { grid-column:1/-1 }
}
</style>
