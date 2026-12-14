import {bound} from '../host'

export type Note = {
  reviewId:string;pageId:string;slot:string|null;message:string
  status:'open'|'resolved';revision?:string;resolutionCurrent?:boolean
}
export type Finding = {rule:string;severity:'blocker'|'warning'|'review';message:string;line:number|null}
export type Validation = {
  result:'pass'|'blocked'|'incomplete'|null;diagnostics:Finding[];diagnosticsTruncated:boolean
  status:'current'|'stale'|'unknown';scope:string|null;revision:string|null;checkedRevision:string|null
}
export type Notes = {items:Note[];cursor?:string;complete:boolean;remaining?:number;validation?:Validation}

export async function readNotes(pageId:string,cursor?:string) {
  const page = await bound<Notes>('project_review',{op:'review pull',payload:{pageId,includeResolved:true,...(cursor ? {cursor} : {})}})
  if (!Array.isArray(page?.items) || page.items.some(item => item.pageId !== pageId || !['open','resolved'].includes(item.status))) throw Error('Invalid note page')
  return page
}
export async function addNote(pageId:string, slot:string, message:string) {
  const result = await bound<{reviewId:string;status:string}>('project_review',{op:'review add',payload:{pageId,...(slot?{slot}:{}),message}})
  if (!result?.reviewId || result.status !== 'open') throw Error('Note was not recorded')
}
