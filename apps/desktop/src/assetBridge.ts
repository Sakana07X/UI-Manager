import {shallowRef, watch} from 'vue'
import {native, project, choosing, type IntakeCommand} from './host'
import {t} from './preferences'

export const openLicenses=['MIT','Apache-2.0','BSD-2-Clause','BSD-3-Clause','ISC','CC-BY-4.0']
export function validNotice(license:string,author:string,notice:string) {
  if (!author || !notice.includes(author) || new TextEncoder().encode(notice).length>65536) return false
  const body=notice.toLowerCase().replace(/[\s,]+/g,' ')
  const has=(...terms:string[])=>terms.every(term=>body.includes(term))
  switch(license){
    case 'MIT': return has('copyright','permission is hereby granted') &&
      (has('without warranty') || has('provided','as is'))
    case 'Apache-2.0': return has('apache license version 2.0','terms and conditions for use reproduction and distribution','grant of copyright license')
    case 'BSD-2-Clause':
    case 'BSD-3-Clause': return has('redistribution and use in source and binary forms','redistributions of source code must retain',
      'redistributions in binary form must reproduce','this list of conditions','following disclaimer') &&
      has('neither the name')===(license==='BSD-3-Clause') && has('endorse or promote')===(license==='BSD-3-Clause')
    case 'ISC': return has('permission to use copy modify','distribute this software','disclaims all warranties')
    case 'CC-BY-4.0': return has('creative commons','attribution 4.0 international','licensed rights','license conditions')
    default: return false
  }
}
export const libraryRevision=shallowRef(0)
export type BatchItem={
  name:string; fileName:string; id:string; kind:string; digest:string|null
  status:Preview['status']|'skipped'
}
export type Batch={review:string;scope:Scope;items:BatchItem[];truncated:boolean}
export type BatchReceipt={scope:Scope;added:string[];failed:string[];cleanup:boolean;cleanupWarning?:boolean}
export type Scope='global'|'project'
export type Target={scope:Scope;projectId?:string}
export type Row={path:string;status:string;sha256:string;version?:string;previousVersion?:string}
export type Identity={scope:Scope;id:string;kind:string;author:string;license:string}
export type Preview=Identity & {
  review:string; fileName:string; sizeBytes:number; digest:string
  status:'ready'|'duplicate'|'conflict'|'material-only'; rows:Row[]
  copiedFrom?:'global'; material?:string; handoff?:string; candidate?:Record<string,unknown>
}
export type Entry=Identity & {copyable?:boolean;path:string;sha256:string;sourceSha256:string;version?:string}
export type Library={items:Entry[];truncated:boolean}
export type Result={status:'committed'|'duplicate';id:string;scope:Scope;cleanupWarning?:boolean}
export function cleanupNote(receipt:Result|BatchReceipt) {
  if (!receipt.cleanupWarning && !('cleanup' in receipt && receipt.cleanup===false)) return ''
  return t(' 部分临时文件未清理，请检查后再导入。',' Some temporary files remain. Check before importing again.')
}
export type IconHit={id:string;aliases:string[];usage:string}
export const iconId=/^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/

export function target(scope:Scope):Target {
  if (scope==='global') return {scope}
  if (!project.value?.ready || project.value.readOnly || choosing.value) throw Error('INVALID_SESSION')
  return {scope,projectId:project.value.id}
}
export async function intake<T>(name:IntakeCommand,to:Target,payload:Record<string,unknown>={}):Promise<T>{
  if (!native) throw Error('NO_BRIDGE')
  if (name!=='intake_cancel' && name!=='intake_cancel_batch' && to.scope==='project' && to.projectId!==target('project').projectId)
    throw Error('INVALID_SESSION')
  const args=name==='intake_choose_batch'
    ? {folder:payload.folder,choice:{...(payload.choice as object),...to}} : {...payload,...to}
  return await native.invoke(name,args) as T
}
export function cancelStage(to:Target,review:string,batch=false) {
  return intake<{status:string}>(batch?'intake_cancel_batch':'intake_cancel',to,{review})
}
export function validBatch(batch:Batch,scope:Scope) {
  return batch.scope===scope && !!batch.review && Array.isArray(batch.items) && batch.items.length<=20 &&
    new Set(batch.items.map(row=>row.name)).size===batch.items.length &&
    batch.items.every(item=>item.name && item.id && item.kind && item.fileName && !/[/\\]/.test(item.fileName) &&
      (item.status==='skipped' || (['ready','duplicate','conflict','material-only'].includes(item.status) &&
        !!item.digest && /^[a-f0-9]{64}$/.test(item.digest))))
}
export function validPreview(value:Preview,scope:Scope) {
  return value.scope===scope && typeof value.review==='string' && !!value.review &&
    !!value.id && typeof value.fileName==='string' && Array.isArray(value.rows) &&
    ['ready','duplicate','conflict','material-only'].includes(value.status)
}
export function explain(error:unknown):string {
  const code=String(error)
  if (code.includes('cancelled')) return t('已取消，未写入资产。','Cancelled. No assets were written.')
  if (/NOTICE_REQUIRED|RIGHTS_REQUIRED/.test(code)) return t('请粘贴含作者署名的完整许可文本。','Paste the full license including attribution.')
  if (code.includes('CONFLICT')) return t('发现同名资产，旧版本不会被覆盖。','An existing item has this name and will not be overwritten.')
  if (code.includes('INVALID_SESSION') || code.includes('INVALID_STAGE') || code.includes('STALE_REVISION')) return t('预审已失效，请重新选择文件。','Review expired. Choose the file again.')
  if (code.includes('INVALID') || code.includes('UNSUPPORTED')) return t('请检查格式、文件大小、来源和许可声明。','Check the format, size, attribution and license.')
  return t('未能完成操作。请核对资产清单后重试。','Operation incomplete. Check the asset list and retry.')
}

// One in-memory transfer, bound to the selected project revision and page.
// A Studio draft, never the business view, receives this reference.
export type IconRequest={projectId:string;revision:string;page:string;slot:string;icon:string}
export const insertion=shallowRef<IconRequest>()
export const assetRevision=shallowRef(0)
watch(()=>project.value?.id,()=>{insertion.value=undefined})
