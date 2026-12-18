<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { t } from '../preferences'
import { project as workspace } from '../host'
import type { Page } from './model'

const props=defineProps<{pages:Pick<Page,'id'|'title'>[]; busy?:boolean; routes:Record<string,string>}>()
const current=defineModel<string>({required:true})
const list=ref<HTMLElement>()
const options=computed(()=>{
  const project=workspace.value
  const records=new Map(project?.pages.map(p=>[p.id,p]))
  const pending=new Set(project?.bindingPending)
  return props.pages.map(({id,title})=>{
    const record=records.get(id)
    const route=props.routes[id] || record?.route || record?.view?.replace(/^src\/views\//,'') || id
    const view=record?.view
    if(record && !record.imported)return {id,title,route,view}
    const known=project?.bindingStatus==='confirmed' ||
      (project?.bindingStatus==='pending' && project.bindingPending)
    const status=!known || !view ? 'unknown' : pending.has(view) ? 'pending' : 'confirmed'
    const label=status==='unknown' ? t('未确认','Unverified') :
      status==='pending' ? t('待核实','Pending') : t('已核实','Confirmed')
    return {id,title,route,status,label,view}
  })
})
const showRoutes=computed(()=>props.pages.length>8 || new Set(props.pages.map(p=>p.title)).size!==props.pages.length)
const tabStop=computed(()=>props.pages.some(p=>p.id===current.value)?current.value:props.pages[0]?.id)
watchPostEffect(()=>{
  const box=list.value
  if (!box || !options.value.some(p=>p.id===current.value)) return
  const item=box.querySelector<HTMLElement>('[aria-current=page]')
  if(!item)return
  const top=item.offsetTop, bottom=top+item.offsetHeight
  if(top>=box.scrollTop && bottom<=box.scrollTop+box.clientHeight)return
  box.scrollTo({top:top-(box.clientHeight-item.offsetHeight)/2,
    behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
})
function navigate(event:KeyboardEvent,index:number) {
  const last=props.pages.length-1
  const next=({Home:0,End:last,ArrowUp:Math.max(0,index-1),ArrowDown:Math.min(last,index+1)} as Record<string,number>)[event.key]
  if(typeof next!=='number' || event.altKey || event.ctrlKey || event.metaKey)return
  event.preventDefault()
  list.value?.querySelectorAll('button')[next]?.focus()
}
</script>

<template>
  <div ref="list" role="group" data-studio-pages :aria-label="t('选择页面','Choose a page')">
    <button v-for="(item,i) in options" :key="item.id" type="button" :data-studio-page-option="item.id"
      :disabled="busy" :aria-current="current===item.id?'page':undefined" :tabindex="tabStop===item.id?0:-1"
      :aria-description="item.label" :aria-label="item.title+' · '+(item.view || item.route)"
      :title="[item.title,item.route,item.label].filter(Boolean).join(' · ')" @keydown="navigate($event,i)" @click="current=item.id">
      <strong>{{item.title}}</strong>
      <span v-if="item.status" role="img" :aria-label="item.label" :data-page-binding-state="item.status">
        {{item.status==='confirmed'?'✓':item.status==='pending'?'!':'?'}}
      </span>
      <bdi v-if="showRoutes || item.status">{{item.route}}</bdi>
    </button>
  </div>
</template>

<style scoped>
[data-studio-pages] {position:relative; max-block-size:17rem; overflow:auto; scrollbar-width:thin; padding:.35rem}
button {
  inline-size:100%; display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center;
  text-align:start; gap:.1rem .25rem; padding:.35rem .5rem; border-color:transparent
}
strong,bdi {white-space:nowrap; overflow:hidden; text-overflow:ellipsis}
bdi {grid-column:1/-1; font-size:var(--ui-caption); font-family:var(--ui-mono)}
button:not([aria-current]) bdi {color:var(--ui-text-secondary)}
span {border-radius:50%; inline-size:1.2em; line-height:1.2; text-align:center; font-weight:700; background:var(--ui-bg-subtle); color:var(--ui-text-muted)}
[data-page-binding-state=pending] {color:var(--ui-warning); background:var(--ui-warning-subtle)}
[data-page-binding-state=confirmed] {color:var(--ui-success); background:var(--ui-success-subtle)}
</style>
