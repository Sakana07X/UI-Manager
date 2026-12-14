import { lang, t } from '../preferences'
import type { Page, Row } from './model'
import { catalog, byId, sources, type Timing, type Geometry } from '../components/references'

export type Evidence = {id:string; ref:string; title:string; source:string; sourceKey:string; url:string; category:string; applies:string; avoid:string; license:string}
export type Complement = {
  id:string; kind:string; source:string; sourceKey:string; url:string; ref:string; license:string
  title:string; when:string; recommendation:string; counterexample:string
  sections?:string[]; timing?:Timing; geometry?:Geometry[]
}
export type Proposal = {
  revision:string; pageId:string; status:'ready'|'needs-input'; scenario:string; scenarioId:string; layout:string
  style:string; color:string; typography:string; interaction:string; applicability:string
  tradeoffs:string[]; risks:string[]; constraints:string[]; missing:string[]; conflicts:string[]; dependencies:string[]
  responsive:{desktop:string;tablet:string;mobile:string}
  upstreamEvidence:Evidence[]; patch:null|{region:'main';rows:Row[]}
  candidates?:Proposal[]; previewable?:boolean; impact?:string; complements?:Complement[]
  page?:Page|null; route?:string; view?:string; requiresBinding?:boolean
  layoutNote?:string
  layoutOption?:{id:string;rows:Row[];responsive:Proposal['responsive'];dependencies:string[]}
}

export const scenarios=catalog.entries.filter(item=>item.kind==='scenario')

function linked(v:Proposal, item:Complement){
  const known=byId.get(item.id)
  const origin=known&&sources.get(known.sourceId)
  return origin && known.appliesTo?.includes(v.scenarioId) && item.kind===known.kind &&
    item.source===known.sourceId && item.sourceKey===known.sourceKey && item.url===known.url && origin.ref===item.ref && origin.license===item.license
}
export function proven(v:Proposal) {
  return scenarios.some(row=>row.id===v.scenarioId) &&
    v.upstreamEvidence.some(item=>item.id===v.scenarioId) &&
    (v.complements??[]).every(item=>linked(v,item)) &&
    v.upstreamEvidence.every(item=>{
      const known=byId.get(item.id)
      const origin=known && sources.get(known.sourceId)
      return known && origin && known.sourceKey===item.sourceKey && known.url===item.url &&
        item.source===known.sourceId && item.ref===origin.ref && item.license===origin.license
    })
}

export function layoutVariant(v:Proposal|undefined) {
  const option=v?.layoutOption
  if(!v || !option || v.status!=='ready')return
  const item=v.complements?.find(entry=>entry.id===option.id && entry.kind==='layout')
  const ref=byId.get(option.id)
  if(!item || !linked(v,item) || !ref?.sections || !Array.isArray(option.rows))return
  const keys=ref.geometry?.map(cell=>cell.key) ??
    ref.sections.map(part=>part.en.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-'))
  const slots=option.rows.flatMap(row=>row.blocks.map(b=>b.id))
  if(!keys.length || keys.length!==slots.length || !keys.every((key,i)=>slots[i]===key))return
  const impact=ref.geometry
    ? t('原图的趋势跨两行，本项目不支持跨行。改为趋势独占一行、四项指标两两并排、近期动态在末行；手机按顺序堆叠。','The source trend spans two rows. This grid cannot span rows, so the trend sits above two metric pairs and activity. On phones all six stack.')
    : t('沿用来源的区块顺序，每行一个命名槽。名称不代表已实现的功能。','Use the source section order, one named slot per row. Slot names are not implemented features.')
  const labels=new Map(keys.map((key,i)=>[key,ref.sections?.[i]?.[lang.value]??key] as const))
  return {option,ref,impact,labels}
}

export type LayoutVariant = NonNullable<ReturnType<typeof layoutVariant>>
