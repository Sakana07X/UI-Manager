import {validBatch,validPreview,type Batch,type Entry,type Preview,type Scope} from '../../assetBridge'

export function validAuthor(value:unknown) {
  return typeof value==='string' && !!value.trim() && value.length<=256 && !/[<>:/\\\p{Cc}\p{Cf}]/u.test(value)
}

export function validSelection(response:Preview|Batch,scope:Scope,multiple:boolean,origin?:Entry,iconsOnly?:boolean) {
  if ('items' in response) return multiple && validBatch(response,scope) &&
    (!('author' in response) || validAuthor(response.author)) &&
    response.items.every(row=>!/[\\/]/.test(row.id+row.kind) && (!('author' in row) || validAuthor(row.author)))
  return !multiple && validPreview(response,scope) && validAuthor(response.author) &&
    !/[\\/]/.test(response.fileName+response.id+response.kind) &&
    response.rows.every(row=>!/(^\/|\\|:|(?:^|\/)\.\.(?:\/|$))/.test(row.path)) &&
    (!origin || (response.copiedFrom==='global' && response.id===origin.id && response.kind===origin.kind)) &&
    (!iconsOnly || response.id.startsWith('custom:'))
}
