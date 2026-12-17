import { digest } from './files.js'
import { SaxesParser } from 'saxes'
import { type source } from './assets.js'
import { slug, type Project } from './model.js'

type Index = {
  version:string; prefix:string; viewBox:string; strokeWidth:number
  icons:Record<string,{d?:string}>
  source:{verification:string; licensePath:string; licenseSha256:string; upstreamRef:string}
}
const shapes = new Set(['path','circle','line','ellipse','rect','polyline','polygon','g'])
const attrs = new Set(['viewBox','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin',
  'stroke-miterlimit','fill-rule','clip-rule','opacity','d','points','r','rx','ry','cx','cy','x','y','x1','y1','x2','y2','width','height'])

function attribute(key: string, value: string) {
  if (key === 'xmlns' && value === 'http://www.w3.org/2000/svg') return ''
  if (!attrs.has(key) || /[^\w#.,\s+-]/.test(value)) throw new Error('Unsupported SVG attribute ' + key)
  return ' ' + key + '="' + value + '"'
}
function custom(name: string, xml: string) {
  const parser = new SaxesParser()
  let output = ''
  let root = false
  const reject = () => { throw new Error('Unsupported SVG element in ' + name) }
  parser.on('doctype', reject)
  parser.on('cdata', reject)
  parser.on('processinginstruction', reject)
  parser.on('text', t => { if (t.trim()) reject() })
  parser.on('opentag', tag => {
    const first = !root
    if (first ? tag.name !== 'svg' : !shapes.has(tag.name)) reject()
    root = true
    const filtered = Object.entries(tag.attributes).map(([k,v]) => attribute(k,v)).join('')
    output += (first ? '<symbol id="' + name + '"' : '<' + tag.name) + filtered + '>'
  })
  parser.on('closetag', tag => { output += '</' + (tag.name === 'svg' ? 'symbol' : tag.name) + '>' })
  parser.write(xml).close()
  if (!root) reject()
  return output
}
type Assets = ReturnType<typeof source>
function license(index: Index, assets: Assets) {
  const file = 'icons/licenses/' + index.prefix + '.txt'
  const src = index.source
  if (src.verification !== 'verified' || src.licensePath !== 'registry/core/shared/' + file) {
    throw new Error('Unverified offline icon source: ' + index.prefix)
  }
  const notice = assets.read(file,index.version)
  if (digest(notice) !== src.licenseSha256) throw new Error('Invalid license digest: ' + file)
  const text = (src.upstreamRef + '\n' + notice).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  return '<metadata>' + text + '</metadata>'
}
function licenseTerms(license: string, notice: string) {
  const body=notice.toLowerCase().replace(/[\s,]+/g,' ')
  const has=(...terms:string[])=>terms.every(term=>body.includes(term))
  switch(license){
    case 'MIT': return has('copyright','permission is hereby granted') &&
      (has('without warranty') || has('provided','as is'))
    case 'Apache-2.0': return has('apache license version 2.0','terms and conditions for use reproduction and distribution','grant of copyright license')
    case 'BSD-2-Clause':
    case 'BSD-3-Clause': return has('redistribution and use in source and binary forms','redistributions of source code must retain',
      'redistributions in binary form must reproduce','this list of conditions','following disclaimer') &&
      has('neither the name')===(license==='BSD-3-Clause') && has('endorse or promote')===(license==='BSD-3-Clause')
    case 'ISC': return has('permission to use copy modify','distribute this software','disclaims all warranties')
    case 'CC-BY-4.0': return has('creative commons','attribution 4.0 international','licensed rights','license conditions')
    default: return false
  }
}
function customNotice(source: string) {
  const match = /^<!-- (\{[^\r\n]*\}) -->\r?\n/.exec(source)
  if (!match) return ''
  const { license, author, notice } = JSON.parse(match[1]!)
  if (license === 'owned' && notice === undefined) return ''
  if (typeof author !== 'string' || !author.trim() || typeof notice !== 'string' ||
      !notice.includes(author) || Buffer.byteLength(notice) > 65536 ||
      !licenseTerms(license, notice)) {
    throw new Error('Invalid custom icon notice')
  }
  return '<metadata>' + notice.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;') + '</metadata>'
}
function symbol(name: string, project: Project, assets: Assets, index?: Index) {
  const [prefix,id] = name.split(':')
  slug(id)
  if (name !== prefix + ':' + id) throw new Error('Malformed icon: ' + name)
  if (prefix === 'custom') {
    const source = assets.read('icons/' + id + '.svg','0.0.0-local')
    return customNotice(source) + custom(name, source)
  }
  if (!index || prefix !== index.prefix) throw new Error('Missing offline icon: ' + name)
  const entry = index.icons[id]
  const path = entry?.d
  if (!path || !/^[achlmqstvz\d .,+-]+$/i.test(path)) {
    throw new Error('Missing offline icon: ' + name + ' at index ' + index.version)
  }
  const box = index.viewBox
  const width = index.strokeWidth === 0 ? 0 : project.icons.strokeWidth ?? index.strokeWidth
  if (!['0 0 24 24','0 0 256 256'].includes(box) || !Number.isFinite(width) || width < 0 || width > 6) {
    throw new Error('Invalid icon metrics: ' + name)
  }
  const style = width ? 'fill="none" stroke="currentColor" stroke-width="' + width + '" stroke-linejoin="round" stroke-linecap="round"'
    : 'fill="currentColor" stroke="none"'
  return '<symbol id="' + name + '" viewBox="' + box + '" ' + style + '><path d="' + path + '"/></symbol>'
}
export function icons(project: Project, names: Set<string>, assets: Assets) {
  if (project.icons.demo === true) throw new Error('Unavailable project asset: icons/demo.json. Existing lock left unchanged.')
  const refs = [...names].sort()
  const pack = project.icons.pack
  const index = refs.some(n => !n.startsWith('custom:')) ? assets.json<Index>('icons/' + pack + '.index.json') : undefined
  if (index && index.prefix !== pack) throw new Error('Invalid icon prefix: ' + pack)
  const symbols = refs.map(name => symbol(name, project, assets, index))
  if (index) symbols.unshift(license(index,assets))
  return {
    'icons-sprite.svg':['<svg xmlns="http://www.w3.org/2000/svg">', ...symbols, '</svg>'].join('\n'),
    'icons.d.ts':'export type IconName = ' + (refs.map(x => JSON.stringify(x)).join(' | ') || 'never'),
  }
}
