<script setup lang="ts">
import {computed, onBeforeUnmount, ref, shallowRef, watch} from 'vue'
import {useRouter} from 'vue-router'
import {UiButton,UiIcon as SpriteIcon} from '@ui-manager/components'
import {context, project, native, bound, pageId, selectedPage, writing} from '../host'
import {explain, iconId, insertion, type IconHit, type Result} from '../assetBridge'
import {lang,t} from '../preferences'
import SourceIntake from './SourceIntake.vue'
import ToolIcon from './ToolIcon.vue'
import symbols from '../assets/public-icons.svg?raw'
import sprite from '../assets/public-icons.svg?no-inline'

// Only local symbol identifiers from the pinned sheet. Never parse user-supplied SVG here.
const publicNames=Array.from(symbols.matchAll(/<symbol id="([a-z]+:[a-z0-9-]+)" [^>]*data-aliases="([^"]+)"/g),
  m=>({id:m[1]!,aliases:m[2]!.split('|')}))
const prefixes=[...new Set(publicNames.map(({id})=>id.split(':')[0]!))]
const publicFilter=ref('')
const prefix=ref('')
const publicIcons=computed(()=>{
  const term=publicFilter.value.trim().toLowerCase()
  const pool=publicNames.filter(({id})=>!prefix.value || id.startsWith(prefix.value+':'))
  const exact=pool.filter(({aliases})=>aliases.includes(term))
  return exact.length ? exact : pool.filter(({id,aliases})=>id.includes(term) || aliases.some(a=>a.includes(term)))
})
const copiedName=ref('')
async function copyName(id:string){
  try { await navigator.clipboard.writeText(id); copiedName.value=id }
  catch { copiedName.value='manual' }
}
const router=useRouter()
const query=ref('')
const busy=ref(false)
const importing=ref(false)
const matches=shallowRef<IconHit[]>()
const failed=ref('')
const copied=ref('')
const active=ref('')
const slot=ref('')
const slots=computed(()=>context.value?.page===pageId.value?context.value.rows.flat():[])
// File-based routers often give several pages the same title (e.g. index).
// Use the actual target ID, never a route inferred from a filename.
function targetLabel(entry:{title:string;id:string}){
  return entry.title===entry.id ? entry.id : entry.title+' · '+entry.id
}
const selected=computed(()=>matches.value?.find(hit=>hit.id===active.value))
const ready=computed(()=>!!native && !!project.value?.ready && !project.value.readOnly)
let sequence=0
function invalidate(){
  ++sequence
  busy.value=false
  failed.value=''
  copied.value=''
  matches.value=undefined
  active.value=''
}
watch([query,lang,()=>project.value?.id,()=>project.value?.revision],invalidate,{flush:'sync'})
watch(slots,()=>{slot.value=''})
onBeforeUnmount(invalidate)
async function find(){
  if (!ready.value || busy.value || !query.value.trim())return
  invalidate()
  const request=sequence
  busy.value=true
  try{
    const result=await bound<{items:IconHit[]}>('project_icon_search',{query:query.value.trim(),lang:lang.value,limit:30})
    if(request!==sequence)return
    if(!Array.isArray(result.items) || result.items.some(hit=>!iconId.test(hit.id)||typeof hit.usage!=='string'))throw Error('Invalid search response')
    matches.value=result.items
    active.value=result.items[0]?.id ?? ''
  }catch(error){if(request===sequence)failed.value=explain(error)}
  finally{if(request===sequence)busy.value=false}
}
async function admitted(item:Result){
  query.value=item.id.replace(/^custom:/,'')
  await find()
  if(matches.value?.some(hit=>hit.id===item.id))active.value=item.id
}
async function copy(){
  const item=selected.value
  if(!item)return
  try{
    await navigator.clipboard.writeText(item.usage)
    if(selected.value===item)copied.value=item.id
  }catch{failed.value=t('请选中调用代码手动复制。','Select the snippet to copy it manually.')}
}
async function insert(){
  const item=selected.value
  const current=project.value
  if(!item || !current?.ready || current.readOnly || writing.value || !slots.value.includes(slot.value))return
  insertion.value={projectId:current.id,revision:current.revision,page:pageId.value,slot:slot.value,icon:item.id}
  if(await router.push('/studio')) {
    insertion.value=undefined
    failed.value=t('未能打开编排器。','Unable to open Studio.')
  }
}
</script>
<template>
  <section class="icon-lab" data-project-icons>
    <header class="bar">
      <h2>{{t('项目图标','Project icons')}}</h2>
      <UiButton v-if="ready" variant="secondary" :disabled="writing" data-import-svg :aria-expanded="importing" @click="importing=!importing">
        <ToolIcon name="folder" />{{importing?t('收起并取消暂存','Close and cancel staging'):t('导入本地 SVG','Import local SVG')}}
      </UiButton>
    </header>
    <p v-if="!native">{{t('使用桌面应用访问本机图标索引和导入功能。','Use the desktop app for local icon search and import.')}}</p>
    <p v-else-if="project?.readOnly">{{t('只读项目不能导入或插入图标。','A read-only project cannot import or insert icons.')}}</p><p v-else-if="!ready">
      {{t('图标检索与导入使用当前项目的图标库。','Search and import use the active project’s icon library.')}}
      <RouterLink to="/connect">{{t('打开项目','Open a project')}}</RouterLink>
    </p>
    <template v-else>
      <div v-if="importing" class="icon-import"><SourceIntake scope="project" icons-only @admitted="admitted"/></div>
      <form @submit.prevent="find">
        <input type="search" v-model="query" data-icon-query maxlength="96" :placeholder="t('按中英文搜索，例如：查找 / search','Search by alias, e.g. search or 查找')" :aria-label="t('搜索项目图标','Search project icons')">
        <UiButton type="submit" :disabled="busy || !query.trim()">{{t('查找图标','Find icons')}}</UiButton>
      </form>
      <p v-if="busy" role="status">{{t('搜索中…','Searching…')}}</p>
      <p v-if="failed" role="alert">{{failed}}</p>
      <p v-if="matches && !matches.length" role="status">{{t('当前图标库中没有匹配结果。','No match in this project’s icon library.')}}</p>
      <div class="icons" v-if="matches?.length">
        <button type="button" v-for="item in matches" :key="item.id" :data-icon-result="item.id" :aria-pressed="active===item.id" @click="active=item.id;copied='';failed=''">
          <SpriteIcon v-if="!item.id.startsWith('custom:')" :sprite="sprite" :name="item.id" size="26"/>
          <small v-else>{{t('本机 SVG · 仅名称','Local SVG · name only')}}</small>
          <strong>{{item.id}}</strong>
          <small>{{item.aliases?.join(' · ')}}</small>
        </button>
      </div>
      <section v-if="selected" class="icon-detail">
        <div class="bar">
          <code>{{selected.usage}}</code>
          <UiButton variant="secondary" data-copy-icon @click="copy"><ToolIcon name="copy"/>{{copied===active?t('已复制','Copied'):t('复制调用代码','Copy snippet')}}</UiButton>
        </div>
        <label>{{t('目标页面','Page')}}
          <select v-model="pageId" :disabled="writing" aria-describedby="icon-target-path">
            <option v-for="entry in project?.pages" :key="entry.id" :value="entry.id">{{targetLabel(entry)}}</option>
          </select>
        </label>
        <p id="icon-target-path" role="status">{{selectedPage?.view || selectedPage?.id}}</p>
        <label>{{t('区块','Section')}}
          <select v-model="slot" data-icon-slot :disabled="!slots.length || writing">
            <option value="" disabled>{{t('选择要放置图标的区块','Choose a section')}}</option>
            <option v-for="entry in slots" :key="entry" :value="entry">{{entry}}</option>
          </select>
        </label>
        <p v-if="context && !context.complete">{{t('仅列出当前上下文中的区块。','Showing only sections in the current page context.')}}</p>
        <p>{{t('替换所选区块的前置图标。只修改草稿，审阅同步后才写入项目。','Replaces the section’s leading icon in a draft. Only an approved sync writes to the project.')}}</p>
        <UiButton data-insert-icon :disabled="!slot || writing" @click="insert">{{t('插入编排草稿','Insert into draft')}} · {{selectedPage?.id}}</UiButton>
      </section>
    </template>
    <details class="public-browser" :open="!ready" data-public-icons>
      <summary>{{t('浏览随附图标','Browse bundled icons')}} · {{ publicNames.length }}</summary>
      <p>{{t('随附的上游选集，不是完整图标库。点击复制标识；插入页面请使用当前项目检索。','Bundled selections, not complete icon sets. Click to copy an ID. Use project search to insert it.')}}</p>
      <div class="bar" role="search">
        <input v-model="publicFilter" data-public-icon-query type="search" :spellcheck="false"
          :aria-label="t('按中英文或图标 ID 搜索','Search by alias or icon ID')" :placeholder="t('搜索图标，例如 设置 / settings','Search icons, e.g. settings')">
        <select v-model="prefix" :aria-label="t('图标来源','Icon source')">
          <option value="">{{t('全部来源','All sources')}}</option>
          <option v-for="pack in prefixes" :key="pack" :value="pack">{{pack}}</option>
        </select>
      </div>
      <p role="status" v-if="copiedName">{{copiedName==='manual' ? t('请手动复制图标标识','Select an ID to copy manually') : t('已复制：','Copied: ')+copiedName}}</p>
      <p role="status" v-if="!publicIcons.length">{{t('无匹配图标','No icons found')}}</p>
      <div class="icons">
        <button v-for="{id} in publicIcons" :key="id" type="button" :data-public-icon="id" @click="copyName(id)">
          <SpriteIcon :sprite="sprite" :name="id" size="26" />
          <code>{{id}}</code>
        </button>
      </div>
    </details>
  </section>
</template>
<style scoped>
.public-browser summary { font-weight:600 }
.public-browser .bar,.public-browser p { margin-block:.75rem }
.public-browser .bar { flex-wrap:wrap }
.public-browser input { max-inline-size:100% }
.public-browser code { user-select:text; font-size:.8rem }
.icon-lab,.icon-detail { display:grid; gap:.875rem; min-width:0; max-width:62rem }
.icon-lab p { margin:0; color:var(--ui-text-secondary); font-size:.875rem }
.icon-lab p[role=alert] { color:var(--ui-danger) }
.icon-lab form { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem }
.icon-lab input { flex:1 1 15rem }
.icon-lab :is(input,select) { min-height:2.4rem; padding:.45rem .75rem; border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); background:var(--ui-bg-surface) }
.icons { display:grid; gap:.625rem; grid-template-columns:repeat(auto-fit,minmax(min(10rem,100%),1fr)) }
.icons button { display:grid; justify-items:start; gap:.35rem; min-width:0; overflow-wrap:anywhere; text-align:left; padding:.9rem; border:1px solid var(--ui-border-subtle); background:var(--ui-bg-surface); border-radius:.5rem }
.icons button[aria-pressed=true] { border:2px solid var(--ui-brand); background:var(--accent-wash); color:var(--ui-text-primary) }
.icon-detail,.icon-import { padding-block:1rem; border-block:1px solid var(--rule); max-width:42rem }
.icon-detail label { display:grid; grid-template-columns:auto minmax(0,1fr); gap:.75rem; align-items:center }
.icon-detail :is(button,code) { justify-self:start; overflow-wrap:anywhere }
.icon-detail select { min-inline-size:0 }
#icon-target-path { margin-block-start:-.5rem; overflow-wrap:anywhere; user-select:text }
[data-insert-icon] { max-inline-size:100%; white-space:normal }
</style>
