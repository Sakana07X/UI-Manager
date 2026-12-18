import type { PaletteSeeds } from '../host'
import type { catalog } from '../components/references'

export function paletteSeeds(entry:typeof catalog.entries[number]):PaletteSeeds {
  const {primary,secondary,accent,background,foreground}=entry.palette!.values
  return {primary,secondary,cta:accent,background,text:foreground}
}
export function paletteCommand(seeds:PaletteSeeds) {
  return 'ui-manager palette synthesize '+Object.entries(seeds).map(([key,hex])=>'--'+key+' "'+hex+'"').join(' ')+' --json'
}
export type Modes = Record<'light'|'dark',Record<string,string>>
export type Text = {zh:string; en:string}
export type Item = {id:string; title:Text; tags:string[]}
export type Interaction = {trigger:string; target:string; feedback?:string; params?:Record<string,string>}
export type Block = {id:string; label?:string; icon?:string; component?:string; span:number; interactions?:Interaction[]}
export type Row = {grid:string; columns?:string[]; blocks:Block[]; tabletGrid?:string; mobileGrid?:string}
export type Page = {
  id:string; title:string; parentPageId?:string; regions:Record<string,Row[]>
  overlays:{id:string;component?:string}[]
}
export type Draft = {
  pages:Page[]; palette:string; typography:string; density:string
  motion:'none'|'subtle'|'expressive'; iconPack:string; stroke:number; transition:string
}
export type Library = {
  recipes:(Item & {pages:Page[]})[]; components:Item[]; icons:Item[]
  palettes:(Item & {modes:Modes; extras?:Modes})[]
  transitions:(Item & {enter:{durationMs:number;xPx:number};leave:{durationMs:number}})[]
}
export type Citation = {id:string; ref:string}
export type DraftEvidence = {pageId:string; basis:Citation[]; related:Citation[]; layoutId?:string}
export type SlotSummary = {title?:string; summary?:string; components:string[]; headings:string[]; controls:string[]}
export function blockTitle(block:Pick<Block,'id'|'label'|'component'>, summary?:SlotSummary) {
  const text=block.label?.trim() || summary?.title?.trim() || summary?.headings[0]?.trim()
  if (text) return text
  return (block.id || block.component || '').replace(/[-_]+/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2')
    .replace(/\b[a-z]/g,letter=>letter.toUpperCase())
}
export type DocumentState = {
  slotSummaries?:Record<string,{view:string;slots:Record<string,SlotSummary>}>
  savedEvidence?:DraftEvidence; evidenceUnavailable?:boolean
  readOnly?:boolean; projectName:string; revision:string; shell:string; library:Library; routes:Record<string,string>
  draft:Draft; saved?:Draft; undoDepth:number; historyConflict:boolean
}
export type Change = {key:string; before:unknown; after:unknown}
export type Review = {
  kind:'apply'|'undo'; review:string; base:string; changes:Change[]; tokens:string
  outputs:string[]; pending:string[]; lockChanged:boolean
}
export type Playback = {enter:number;leave:number;distance:number;scale:number}
export const grids = ['12','6+6','8+4','4+8','3+9','9+3','4+4+4','3+6+3'] as const
export const copy = <T>(v:T):T => JSON.parse(JSON.stringify(v))
export function unique(prefix:string, names:string[]) {
  if (!names.includes(prefix)) return prefix
  let n = 2
  while (names.includes(prefix + '-' + n)) n++
  return prefix + '-' + n
}

export function slots(page:Page) {
  return Object.values(page.regions).flatMap(rows => rows.flatMap(row => row.blocks))
}

export function pack(rows:Row[], index:number, grid:string) {
  const row = rows[index]
  if (!row || !(grids as readonly string[]).includes(grid)) return
  const widths = grid.split('+').map(Number)
  const blocks = rows.slice(index).flatMap(r => r.blocks)
  if (widths.length > blocks.length) return
  // Only split or consume neighboring rows; retain untouched overrides further down.
  let end = index, consumed = 0
  while (consumed < widths.length) consumed += rows[end++]!.blocks.length
  const first = widths.map((span,i) => ({...blocks[i]!,span}))
  const rest = blocks.slice(widths.length,consumed).map(block => ({grid:'12',blocks:[{...block,span:12}]}))
  rows.splice(index,end-index,{grid,blocks:first},...rest)
}

export function addRecipe(draft:Draft, pages:Page[]) {
  const used = draft.pages.map(p => p.id)
  const redirects = new Map<string,string>()
  for (const page of pages) {
    const id = unique(page.id,used)
    redirects.set(page.id,id)
    used.push(id)
  }
  const additions = copy(pages)
  for (const page of additions) {
    page.id = redirects.get(page.id)!
    if (page.parentPageId) page.parentPageId = redirects.get(page.parentPageId)
    for (const action of slots(page).flatMap(block => block.interactions ?? [])) {
      const other = action.target.startsWith('route:') && redirects.get(action.target.slice(6))
      action.target = other ? 'route:' + other : action.target
    }
  }
  draft.pages.push(...additions)
  return additions[0]?.id
}

export function contrast(fg:string, bg:string) {
  function luminance(value:string) {
    if (!/^#[0-9a-f]{6}$/i.test(value)) return NaN
    const linear = (i:number) => {
      const x = parseInt(value.slice(i,i+2),16)/255
      return x <= .04045 ? x / 12.92 : ((x+.055)/1.055)**2.4
    }
    return .2126*linear(1) + .7152*linear(3) + .0722*linear(5)
  }
  const a = luminance(fg), b = luminance(bg)
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
}
