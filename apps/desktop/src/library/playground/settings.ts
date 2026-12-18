import type { Entry } from '../showcase/BuiltinCatalog'

export type Material = { blur:number; radius:number; opacity:number }
export type Spec = { entry:Entry } & (
  { kind:'widget'|'motion' } | ({ kind:'material' } & Partial<Material>)
)

export function materialSettings(spec:Partial<Material>):Material {
  const clamp = (v:number, min:number, max:number) => Math.min(max,Math.max(min,Math.round(v)))
  return { blur:clamp(spec.blur ?? 16,0,32), radius:clamp(spec.radius ?? 16,0,32), opacity:clamp(spec.opacity ?? 70,20,100) }
}

export function materialTokens({blur,radius,opacity}:Material) {
  return { '--blur':blur+'px', '--radius':radius+'px', '--opacity':opacity+'%' }
}

function declarations(tokens:Record<string,string|number>) {
  return Object.entries(tokens).map(([key,value]) => key+': '+value+';').join(' ')
}

export function materialCss(settings:Material, board='light') {
  return `.material { ${declarations(materialTokens(settings))}
  color-scheme: ${board==='dark'?'dark':'light'};
  border-radius: var(--radius); background: Canvas; color: CanvasText;
}
@media (prefers-reduced-transparency: no-preference) and (forced-colors: none) {
@supports (backdrop-filter: blur(1px)) {
  .material.glass { backdrop-filter: blur(var(--blur)); background: color-mix(in srgb,Canvas var(--opacity),transparent); }
}
}`
}

export const bounce = 'cubic-bezier(.34,1.56,.64,1)'
function curve(raw:string) {
  const exact = [bounce,'cubic-bezier(.2,.8,.2,1)','cubic-bezier(.34,1.3,.64,1)',
    'cubic-bezier(.22,1,.36,1)','cubic-bezier(.4,0,.2,1)','ease-in-out','ease-out','ease','linear']
  const match = exact.find(value => raw.includes(value))
  if (match) return match
  if (/springy|back|elastic/.test(raw)) return bounce
  if (/discrete|step/.test(raw)) return 'steps(1,end)'
  if (/none$|no interpolation/.test(raw)) return 'none'
  return /inOut/.test(raw) ? 'ease-in-out' : 'ease-out'
}

function objectFor(id:string) {
  if (/switch|checked/.test(id)) return 'switch'
  if (/drawer|sidebar/.test(id)) return 'drawer'
  if (/press|button|hover/.test(id)) return 'press'
  return 'card'
}

export function settings(entry:Entry, widget:boolean) {
  const timing = entry.timing
  const range = timing?.duration.match(/^(\d+)(?:[-–](\d+))?\s*ms/)
  const ms = range?.[2] ? (Number(range[1])+Number(range[2]))/2 : Number(range?.[1] ?? 320)
  const kind = widget ? entry.id.slice(entry.sourceId.length+1) : objectFor(entry.id+' '+timing?.trigger)
  const easing = curve(timing?.easing ?? (kind==='interaction-release'?'springy':''))
  return { kind, duration:Math.max(40,Math.min(600,ms)), easing, amount:kind==='press'?5:12 }
}
export type Settings = ReturnType<typeof settings>

export function widgetConfig({kind,amount,easing}:Settings, duration:number, english:boolean) {
  const variables = {
    '--scale':1+amount/200, '--dim':.9-amount/100,
    '--time':duration+'ms', '--amount':amount+'px',
    '--curve':easing==='none'?'linear':easing,
  }
  return { kind, duration, english, variables }
}

type Origin = { name:string; version:string; license:string }
function exportsFor(origin:Origin, tokens:string, css:string, vue:string) {
  const safe = (s:string) => /^[\p{L}\p{N} .’'-]{1,96}$/u.test(s) && !s.includes('--') ? s : '—'
  const credit = 'Local demo by UI-Manager · Upstream reference: ' +
    [origin.name,origin.version,origin.license].map(safe).join(' · ')
  return { tokens, css:`/* ${credit} */\n${css}`, vue:`<!-- ${credit} -->\n${vue}` }
}

export function motionExport(origin:Origin, config:ReturnType<typeof widgetConfig>, source:string, styles:string) {
  const tokens = `.playable { ${declarations(config.variables)} }`
  const data = JSON.stringify(config).replaceAll('<','\\u003c')
  const vue = source.replace('defineProps<{ config:Config }>()',() => `{ config: ${data} as Config }`)
    .replace('<style scoped src="./index.css"></style>',() => `<style scoped>\n${styles}\n</style>`)
  return exportsFor(origin,tokens,tokens+'\n'+styles,vue)
}

export function materialExport(origin:Origin, material:Material, board:string) {
  const css = materialCss(material,board)
  return exportsFor(origin,css,css,`<template>
  <div class="material glass"><slot>Glass</slot></div>
  <div class="material">Solid</div>
</template>
<style scoped>
${css}
</style>`)
}
