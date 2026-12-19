import type { Entry } from '../showcase/BuiltinCatalog'

type Category = 'liquid'|'frost'|'swiss'|'flat'|'oled'|'bold'|'data'
type Palette = [string,string,string]
type Preset = {category:Category; palette:Palette; radius:number; border:number; shadow:number; density:string}
const presets:Record<string,Preset> = {
  'minimalism-and-swiss-style':{category:'swiss',palette:['#fff','#171717','#dc2626'],radius:0,border:1,shadow:0,density:'airy'},
  'accessible-and-ethical':{category:'swiss',palette:['#fff','#0f172a','#1743af'],radius:8,border:3,shadow:0,density:'airy'},
  'flat-design':{category:'flat',palette:['#ddf8f5','#134e4a','#08766c'],radius:12,border:0,shadow:0,density:'balanced'},
  'dark-mode-oled':{category:'oled',palette:['#000','#fff','#22f3ee'],radius:20,border:1,shadow:10,density:'airy'},
  brutalism:{category:'bold',palette:['#ffec38','#111','#111'],radius:0,border:4,shadow:8,density:'balanced'},
  'vibrant-and-block-based':{category:'bold',palette:['#feebfa','#371759','#ca1643'],radius:24,border:0,shadow:6,density:'airy'},
  'motion-driven':{category:'data',palette:['#251653','#fff','#c4b5fd'],radius:18,border:1,shadow:12,density:'balanced'},
  'micro-interactions':{category:'data',palette:['#fff7ed','#7c2d12','#c2410c'],radius:16,border:1,shadow:6,density:'balanced'},
  'ai-native-ui':{category:'data',palette:['#f5f3ff','#312e81','#7c3aed'],radius:24,border:1,shadow:12,density:'airy'},
  'data-dense-dashboard':{category:'data',palette:['#15233c','#f8fafc','#38bdf8'],radius:6,border:1,shadow:4,density:'compact'},
}
type Glass = {category:'liquid'|'frost'; palette:Palette; blur:number; radius:number; opacity:number; highlight:number}
export type Material = {variant:string} & (Glass|Preset)
export type Spec = {entry:Entry} & ({kind:'widget'|'motion'}|{kind:'material'; material?:Material})

export function materialSettings(entry:Entry):Material {
  const variant = entry.id.replace('uupm-style-','')
  const preset = presets[variant]
  if (preset) return { variant, ...preset }
  const liquid = entry.sourceId==='bilal-liquid-glass'
  return {
    variant, category:liquid?'liquid':'frost', palette:['#fff','#142444',liquid?'#2249bf':'#5147ce'],
    blur:liquid?6:20, radius:entry.id.endsWith('radius')?30:liquid?24:14,
    opacity:entry.id.endsWith('tint')?85:liquid?38:68, highlight:liquid?95:40,
  }
}

export function materialTokens(material:Material) {
  const [base,ink,accent] = material.palette
  const clamp = (v:number, max:number, min=0) => Math.min(max,Math.max(min,Math.round(v)))
  const common = { '--surface-solid':base, '--surface-text':ink, '--surface-accent':accent }
  const radius = clamp(material.radius,32)+'px'
  if ('blur' in material) return { ...common, '--blur':clamp(material.blur,32)+'px', '--radius':radius,
    '--opacity':clamp(material.opacity,100,20)+'%', '--highlight':clamp(material.highlight,100)+'%' }
  return { ...common, '--radius':radius, '--border':clamp(material.border,8)+'px',
    '--shadow':clamp(material.shadow,20)+'px',
    '--density':material.density==='compact'?'12px':material.density==='airy'?'32px':'22px' }
}

export function declarations(tokens:Record<string,string|number>, separator=' ') {
  return Object.entries(tokens).map(([key,value]) => key+': '+value+';').join(separator)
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

const spring = 'cubic-bezier(.3,1.45,.5,1)'
const originals:Record<string,[number,string]> = {
  'big-baboon':[600,'ease'], 'strange-hound':[500,'ease'], 'brave-emu':[500,'ease'],
  'ugly-dog':[500,'cubic-bezier(0,1,.33,1.2)'], 'white-parrot':[160,'ease'],
  'face-switch':[400,'ease'], 'warm-falcon':[150,'ease-out'],
  'afraid-yak':[200,'ease'], 'tame-sloth':[300,'ease-in-out'], 'mean-wolverine':[300,'ease-in-out'],
  'fluffy-fox':[500,'ease'], 'cold-ape':[500,'ease'],
  'actions-copy':[500,spring], 'actions-send':[560,'cubic-bezier(.5,0,.75,0)'],
  'actions-download':[500,'linear'], 'actions-bell':[500,'ease-out'], 'actions-hint':[420,'ease-out'],
  'gestures-radial':[500,spring], 'gestures-step':[500,'cubic-bezier(.16,1,.3,1)'],
  'interaction-release':[480,bounce], 'visible-focus':[300,spring], 'press-opacity':[45,'cubic-bezier(.2,.8,.2,1)'],
}

export function settings(entry:Entry, widget:boolean) {
  const timing = entry.timing
  const range = timing?.duration.match(/^(\d+)(?:[-–](\d+))?\s*ms/)
  const ms = range?.[2] ? (Number(range[1])+Number(range[2]))/2 : Number(range?.[1] ?? 320)
  const kind = widget ? entry.id.slice(entry.sourceId.length+1) : objectFor(entry.id+' '+timing?.trigger)
  const original = widget && originals[kind]
  if (original) return { kind, duration:original[0], easing:original[1], amount:12 }
  const easing = curve(timing?.easing ?? '')
  return { kind, duration:Math.max(40,Math.min(600,ms)), easing, amount:kind==='press'?5:12 }
}
export type Settings = ReturnType<typeof settings>

export function widgetConfig({kind,amount,easing}:Settings, duration:number, english:boolean) {
  const variables = {
    '--gain':amount/12, '--scale':1+amount/200, '--dim':.9-amount/100,
    '--time':duration+'ms', '--amount':amount+'px',
    '--curve':easing==='none'?'linear':easing,
  }
  return { kind, duration, english, blocked:duration===0, easing, amount, variables }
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

export function widgetExport(widget:{ credit:string; source:string; base:string },config:ReturnType<typeof widgetConfig>) {
  const { source, base, credit } = widget
  const tokens = '.playable[data-demo="'+config.kind+'"] { '+declarations(config.variables)+' }'
  const styles = source.slice(source.indexOf('<style scoped>')+'<style scoped>'.length,source.lastIndexOf('</style>'))
  const css = tokens+'\n@scope (.playable[data-demo="'+config.kind+'"]) {\n'+base+styles+'}'
  const data = JSON.stringify(config).replaceAll('<','\\u003c')
  const vue = source.replace("import type { Config } from './registry'",'')
    .replace('defineProps<{ config:Config }>()',() => '{ config: '+data+' }')
    .replace('<style scoped src="./index.css"></style>','')
    .replace('<style scoped>',() => '<style scoped>\n'+base)
  return { tokens, css:'/* '+credit+' */\n'+css, vue:'<!-- '+credit+' -->\n'+vue }
}

export function materialExport(origin:Origin, material:Material, board:string, english:boolean, source:string) {
  const {category,variant} = material
  const tokens = `.materials { ${declarations(materialTokens(material))}
  color-scheme: ${board==='dark'?'dark':'light'};
}`
  const styles = source.slice(source.indexOf('<style scoped>')+'<style scoped>'.length,source.lastIndexOf('</style>'))
  const css = tokens+styles
  const data = JSON.stringify({category,variant,english}).replaceAll('<','\\u003c')
  const vue = source.replace('defineProps<Sample>()',() => data)
    .replace('<style scoped>',() => '<style scoped>\n'+tokens)
  return exportsFor(origin,tokens,css,vue)
}
