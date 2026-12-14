import data from '../../../../packages/design-knowledge/extended.json'

type Text = { zh:string; en:string }
export type Timing = { trigger:string; duration:string; easing:string }
export type Geometry = { key:string; cols:number; rows:number }
type Reference = {
  id:string; kind:string; sourceId:string; topicId:string; sourceKey:string; sourceCategory:string
  sourceCategoryLabel:Text; title:Text; when:Text; recommendation:Text; counterexample:Text
  url:string; tags:string[]; appliesTo?:string[]; sections?:Text[]; timing?:Timing; geometry?:Geometry[]
  design?:{ color:Text; typography:Text; effects:Text }
  palette?:{ sourceKey:string; url:string; values:Record<'primary'|'secondary'|'accent'|'background'|'foreground',string> }
}
type Source = {
  id:string; name:string; version:string; ref:string; author:string; license:string
  licensePath:string; coverage:Text; url:string
}

export const catalog:{ entries:Reference[]; sources:Source[]; topics:{id:string;title:Text}[] } = data
export const byId=new Map(catalog.entries.map(item=>[item.id,item]))
export const sources=new Map(catalog.sources.map(origin=>[origin.id,origin]))
export function licenseLink(origin:Source){
  return origin.licensePath && origin.url+'/blob/'+origin.ref+'/'+origin.licensePath
}
