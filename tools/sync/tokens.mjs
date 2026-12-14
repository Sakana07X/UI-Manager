import postcss from 'postcss'
import {requireThat} from './io.mjs'

export const slots = ('bg-canvas bg-surface bg-elevated bg-subtle text-primary text-secondary text-muted text-inverse ' +
  'border-subtle border-default border-strong brand brand-hover brand-subtle success success-subtle warning ' +
  'warning-subtle danger danger-subtle info info-subtle').split(' ')

function hex(value) {
  requireThat(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value), 'EXPECTED_HEX')
  return (value.length === 4 ? '#' + [...value.slice(1)].map(c => c + c).join('') : value).toUpperCase()
}

// OKLab coordinates permit interpolation without mixing gamma-encoded bytes.
function lab(value) {
  const [r,g,b] = hex(value).slice(1).match(/../g).map(p => {
    const v = parseInt(p,16)/255
    return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4
  })
  const l = Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b)
  const m = Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b)
  const s = Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b)
  return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s]
}

function shade(seed, lightness, amount) {
  const [,a,b] = lab(seed)
  const l = (lightness + amount*(.3963377774*a+.2158037573*b))**3
  const m = (lightness - amount*(.1055613458*a+.0638541728*b))**3
  const s = (lightness - amount*(.0894841775*a+1.291485548*b))**3
  return '#' + [4.0767416621*l-3.3077115913*m+.2309699292*s,
    -1.2684380046*l+2.6097574011*m-.3413193965*s, -.0041960863*l-.7034186147*m+1.707614701*s].map(n => {
    const v = Math.max(0,Math.min(1,n))
    return Math.round(255*(v<=.0031308 ? 12.92*v : 1.055*v**(1/2.4)-.055)).toString(16).padStart(2,'0')
  }).join('').toUpperCase()
}

function luminance(color) {
  const [r,g,b]=color.slice(1).match(/../g).map(c=>parseInt(c,16)/255)
    .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  return .2126*r+.7152*g+.0722*b
}

function fit(table,role,backgrounds,threshold,dark,adjusted,mode) {
  const original=table[role]
  function passes(value) {
    const a=luminance(value)+.05
    return backgrounds.every(key=>{
      const b=luminance(table[key])+.05
      return Math.max(a,b)/Math.min(a,b)>=threshold
    })
  }
  if (passes(original)) return
  for (let i=0;i<=100;i++) {
    const value=shade(original,Math.max(0,Math.min(1,lab(original)[0]+(dark?i:-i)/100)),1-i/100)
    if (passes(value)) {
      adjusted.push({mode,role,original,final:value,threshold})
      table[role]=value
      return
    }
  }
  requireThat(false,'INCOMPATIBLE_BACKGROUNDS')
}

export function palette(input) {
  const colors = new Map(), unsupported = []
  function add(key, value) {
    key = key.replace(/^--(?:color-)?/,'')
    requireThat(!colors.has(key), 'DUPLICATE_TOKEN')
    if (typeof value === 'string' && /^#[a-f0-9]{3}(?:[a-f0-9]{3})?$/i.test(value)) colors.set(key, hex(value))
    else unsupported.push(key)
  }
  if (typeof input === 'string' && input.startsWith('#')) add('brand',input)
  else if (typeof input === 'string') {
    const root = postcss.parse(input, {from:undefined})
    root.walkDecls(decl => {
      if (/^--[a-z][a-z0-9-]*$/.test(decl.prop)) add(decl.prop,decl.value)
      else unsupported.push(decl.prop)
    })
  } else {
    function visit(object, prefix = '', depth = 0) {
      requireThat(depth <= 8, 'TOKEN_DEPTH')
      for (const [key,value] of Object.entries(object)) {
        if (key.startsWith('$')) continue
        const name = prefix ? prefix + '-' + key : key
        if (value && typeof value === 'object' && !('$value' in value)) visit(value,name,depth+1)
        else add(name,value?.$value ?? value)
      }
    }
    visit(input)
  }
  requireThat(colors.size, 'NO_SUPPORTED_TOKENS')
  const seed = colors.get('brand') ?? colors.values().next().value
  const modes = {}, oklch = {}, adjusted=[]
  for (const mode of ['light','dark']) {
    const dark = mode === 'dark'
    const values = dark ? [.17,.21,.25,.28,.96,.85,.74,.18,.32,.46,.66,.79,.85,.29]
      : [.987,1,1,.95,.2,.35,.49,1,.9,.75,.52,.47,.4,.94]
    const table = values.map((l,i) => shade(seed,l,i>=11 ? (i===13 ? .28 : .88) : .08))
    for (const accent of ['#137448','#995500','#B51C35','#1662A6']) {
      table.push(shade(accent,dark ? .8 : .46,.95),shade(accent,dark ? .28 : .94,.24))
    }
    modes[mode] = Object.fromEntries(slots.map((slot,i) =>
      [slot, colors.get(mode + '-' + slot) ?? (dark ? null : colors.get(slot)) ?? table[i]]))
    const tableColors=modes[mode]
    const backgrounds=['bg-canvas','bg-surface','bg-elevated','bg-subtle','brand-subtle']
    for (const role of ['text-primary','text-secondary','text-muted']) fit(tableColors,role,backgrounds,4.5,dark,adjusted,mode)
    for (const role of ['border-default','border-strong']) fit(tableColors,role,backgrounds,3,dark,adjusted,mode)
    for (const role of ['brand','brand-hover']) fit(tableColors,role,['text-inverse'],4.5,dark,adjusted,mode)
    for (const role of ['success','warning','danger','info']) fit(tableColors,role,[role+'-subtle'],4.5,dark,adjusted,mode)
    oklch[mode] = Object.fromEntries(Object.entries(modes[mode]).map(([k,v]) => {
      const [l,a,b] = lab(v)
      const vals = [l,Math.hypot(a,b),(Math.atan2(b,a)*180/Math.PI+360)%360]
      return [k,vals.map(x => Number(x.toFixed(6)))]
    }))
  }
  return {modes,oklch,seed,unsupported,adjusted}
}
