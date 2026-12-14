import {shallowRef, watch} from 'vue'
import {native, project, choosing, type IntakeCommand} from './host'
import {t} from './preferences'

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
export type Result={status:'committed'|'duplicate';id:string;scope:Scope}
export type IconHit={id:string;aliases:string[];usage:string}
export const iconId=/^[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]*$/

export function target(scope:Scope):Target {
  if (scope==='global') return {scope}
  if (!project.value?.ready || project.value.readOnly || choosing.value) throw Error('INVALID_SESSION')
  return {scope,projectId:project.value.id}
}
export async function intake<T>(name:IntakeCommand,to:Target,payload:Record<string,unknown>={}):Promise<T>{
  if (!native) throw Error('NO_BRIDGE')
  if (name!=='intake_cancel' && to.scope==='project' && to.projectId!==target('project').projectId)
    throw Error('INVALID_SESSION')
  return await native.invoke(name,{...payload,...to}) as T
}
export function cancelStage(to:Target,review:string) {
  return intake<{status:string}>('intake_cancel',to,{review})
}
export function validPreview(value:Preview,scope:Scope) {
  return value.scope===scope && typeof value.review==='string' && !!value.review &&
    !!value.id && typeof value.fileName==='string' && Array.isArray(value.rows) &&
    ['ready','duplicate','conflict','material-only'].includes(value.status)
}
export function explain(error:unknown):string {
  const code=String(error)
  if (code.includes('cancelled')) return t('已取消，未写入资产。','Cancelled. No assets were written.')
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
