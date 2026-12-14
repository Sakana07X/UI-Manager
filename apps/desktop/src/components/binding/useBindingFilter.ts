import {computed,ref,shallowRef,watch} from 'vue'
import {project} from '../../host'
import {t} from '../../preferences'
import {limit,type Entry,type Reason} from '../bindingBatch'

export const groups=['all','ready','bound','manual','blocked','selected'] as const
type Group=typeof groups[number]
export const labels=computed(()=>({
  all:t('全部','All'),ready:t('可绑定','Ready'),bound:t('已绑定','Bound'),
  manual:t('人工处理','Manual'),blocked:t('暂时阻止','Blocked'),selected:t('已选','Selected')
}))
export const reasons=computed<Record<Reason,string>>(()=>({
  ok:t('可绑定','Ready to bind'),bound:t('已绑定','Already bound'),
  unsupported:t('不支持自动改写，请人工核对','Review manually; automatic editing unsupported'),
  syntax:t('无法解析 Vue 文件，请检查语法','Cannot parse Vue file. Check its syntax'),
  'layout-missing':t('缺少布局，请先查看工作区诊断','Missing layout. Review Workspace checks'),
  'layout-mismatch':t('布局与清单不一致，请核对本地改动','Layout does not match. Check local changes'),
  conflict:t('文件有冲突，请人工核对','File conflict. Review manually'),
  oversize:t('超出安全预览范围，请人工核对','Too large for safe preview. Review manually'),
}))
export function group(reason:Reason):Group{
  if(reason==='ok')return 'ready'
  if(reason==='bound')return 'bound'
  return reason==='unsupported'||reason==='oversize'?'manual':'blocked'
}

export function useBindingFilter(){
  const filter=ref<Group>('all')
  const query=ref('')
  const offset=ref(0)
  const selected=ref<string[]>([])
  const rows=shallowRef<Entry[]>([])
  const pages=computed(()=>new Map(project.value?.pages.map(p=>[p.id,p])))
  const counts=computed(()=>({
    all:rows.value.length,ready:0,bound:0,manual:0,blocked:0,selected:selected.value.length,
    ...rows.value.reduce((totals,row)=>{const k=group(row.reason);totals[k]=(totals[k]??0)+1;return totals},{} as Partial<Record<Group,number>>)
  }))
  const matching=computed(()=>{
    const q=query.value.trim().toLowerCase().replaceAll('\\','/')
    return rows.value.filter(row=>{
      const matches=filter.value==='all' || (filter.value==='selected'?selected.value.includes(row.pageId):filter.value===group(row.reason))
      return matches && [row.pageId,row.view,pages.value.get(row.pageId)?.title].join(' ').toLowerCase().includes(q)
    })
  })
  const visible=computed(()=>matching.value.slice(offset.value,offset.value+limit))
  const available=computed(()=>visible.value.filter(row=>row.reason==='ok'&&!selected.value.includes(row.pageId)))
  const room=computed(()=>limit-selected.value.length)
  watch([filter,query],()=>{offset.value=0})
  watch(matching,items=>{if(offset.value>=items.length)offset.value=Math.max(0,Math.floor((items.length-1)/limit)*limit)})
  function reset(){
    selected.value=[]
    filter.value='all'
    query.value=''
    offset.value=0
  }
  return {filter,query,offset,selected,rows,pages,counts,matching,visible,available,room,reset}
}
export type BindingFilter=ReturnType<typeof useBindingFilter>
