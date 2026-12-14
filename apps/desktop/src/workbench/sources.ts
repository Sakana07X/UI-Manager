import { lang } from '../preferences'
import { byId, sources } from '../components/references'
import type { DraftEvidence } from './model'

export function resolveSources(trace:DraftEvidence) {
  const rows=[]
  for(const citation of [...trace.basis,...trace.related]){
    const ref=byId.get(citation.id)
    const source=ref && sources.get(ref.sourceId)
    if(!ref || !source || source.ref!==citation.ref)return
    rows.push({ref,source})
  }
  if(rows[0]?.ref.kind!=='scenario')return
  const layout=trace.layoutId ? rows.find(item=>item.ref.kind==='layout' && item.ref.id===trace.layoutId)?.ref : undefined
  if(trace.layoutId && !layout)return
  return {pageId:trace.pageId, title:rows[0].ref.title[lang.value], rows, layout}
}

export type StudioSources = ReturnType<typeof resolveSources>
