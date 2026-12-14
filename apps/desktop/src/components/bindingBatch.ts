import {bound,project} from '../host'

const reasons=['ok','bound','unsupported','syntax','layout-missing','layout-mismatch','conflict','oversize'] as const
export type Reason=typeof reasons[number]
export type Entry={pageId:string;view:string;reason:Reason}
export type BatchKind='bind'|'undo'
export type Change={line:number;column:number;before:string;after:string}
export type Review={
  kind:BatchKind;revision:string|null;recovery?:boolean
  files:(Entry & {edits:Change[]})[]
}
export type Receipt={kind:BatchKind;pageIds:string[];undoAvailable:boolean}
export const limit=5

function invalid():never {throw Error('INVALID_BATCH')}
function sameSet(actual:string[],expected:string[]){
  return actual.length===expected.length && new Set(actual).size===actual.length && expected.every(id=>actual.includes(id))
}
function validFiles(files:Entry[],ids?:string[]){
  const pages=new Map(project.value?.pages.map(p=>[p.id,p.view]))
  if(!Array.isArray(files)||!files.length||files.length>100||
    !files.every(file=>typeof file?.view==='string'&&pages.get(file.pageId)===file.view&&reasons.includes(file.reason))||
    !sameSet(files.map(f=>f.pageId),ids??[...pages.keys()]))invalid()
}
export async function readBindings():Promise<Entry[]> {
  const result=await bound<{files:Entry[]}>('project_binding_scan')
  validFiles(result?.files)
  // Only the review below may contain code, never the inventory.
  return result.files.map(({pageId,view,reason})=>({pageId,view,reason}))
}
const utf8=new TextEncoder()
function validEdit(change:Change) {
  return Number.isSafeInteger(change?.line) && change.line>0 && Number.isSafeInteger(change.column) && change.column>0 &&
    typeof change.before==='string' && typeof change.after==='string' && change.before!==change.after &&
    utf8.encode(change.before).length<=8192 && utf8.encode(change.after).length<=8192
}
export async function reviewBindings(kind:BatchKind,ids:string[],recovery:boolean):Promise<Review>{
  if(kind==='bind'&&(recovery||ids.length<1||ids.length>limit||new Set(ids).size!==ids.length))invalid()
  const review=kind==='bind'?await bound<Review>('project_binding_preview',{pageIds:[...ids]})
    :await bound<Review>('project_binding_undo_preview')
  if(review?.kind!==kind || !Array.isArray(review.files) || review.files.length>limit ||
      (review.recovery??false)!==recovery)invalid()
  validFiles(review.files,kind==='bind'?ids:review.files.map(f=>f.pageId))
  if(review.files.some(f=>f.reason!=='ok')){
    if(review.revision!==null)invalid()
    // Return only explanations for a stale or partially eligible selection.
    return {kind,revision:null,files:review.files.map(({pageId,view,reason})=>({pageId,view,reason,edits:[]}))}
  }
  if(typeof review.revision!=='string'||!/^[a-f0-9]{64}$/.test(review.revision)||
    review.files.some(f=>!Array.isArray(f.edits)||(!recovery&&!f.edits.length)||f.edits.length>5||!f.edits.every(validEdit)))invalid()
  return review
}
// Never send rendered code or paths back to the host. Only its review token
// can authorize this exact set, and native confirmation is still required.
export async function confirmBindings(kind:BatchKind,revision:string,ids:string[]):Promise<Receipt> {
  const receipt=await bound<Receipt>(kind==='bind'?'project_binding_apply':'project_binding_undo',{revision})
  if(receipt?.kind!==kind||typeof receipt.undoAvailable!=='boolean'||!Array.isArray(receipt.pageIds)||
    !sameSet(receipt.pageIds,ids))invalid()
  return receipt
}
