import {SaxesParser} from 'saxes'
import {requireThat} from './io.mjs'

// Match the companion compiler's SVG subset. Reject ambiguous XML and rebuild
// from parsed geometry, never return original markup or preserve scripts.
export function sanitizeSVG(xml) {
  const parser = new SaxesParser()
  const shapes = new Set(['path','circle','line','ellipse','rect','polyline','polygon','g'])
  const attrs = new Set(['viewBox','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin',
    'stroke-miterlimit','fill-rule','clip-rule','opacity','d','points','r','rx','ry','cx','cy','x','y','x1','y1','x2','y2','width','height'])
  const reject = () => requireThat(false, 'UNSUPPORTED_SVG')
  let depth = 0, skip = 0, count = 0, out = ''
  for (const event of ['doctype','processinginstruction','cdata']) parser.on(event, reject)
  parser.on('opentag', ({name,attributes}) => {
    if (++depth > 32) reject()
    if (skip || (depth > 1 && !shapes.has(name))) { skip++; return }
    if (depth === 1 && name !== 'svg') reject()
    if (depth > 1 && name !== 'g') count++
    out += '<' + name
    if (depth === 1) out += ' xmlns="http://www.w3.org/2000/svg"'
    for (const [k,v] of Object.entries(attributes)) {
      if (!attrs.has(k)) continue
      if (!v || /[^\w#.,\s+-]/.test(v)) reject()
      if (k === 'viewBox') {
        const nums = v.trim().split(/[\s,]+/).map(Number)
        requireThat(nums.length === 4 && nums.every(Number.isFinite) && nums[2]>0 && nums[3]>0, 'INVALID_VIEWBOX')
      }
      out += ' ' + k + '="' + v + '"'
    }
    out += '>'
  })
  parser.on('closetag', ({name}) => {
    depth--
    if (skip) skip--
    else out += '</' + name + '>'
  })
  parser.write(xml).close()
  requireThat(count > 0 && depth === 0, 'EMPTY_SVG')
  return out
}
