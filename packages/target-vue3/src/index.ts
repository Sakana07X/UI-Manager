import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { transform } from 'lightningcss'
import { inspect } from './ast.js'
import { digest, inside, commitBatch, exclusive, stamped, rejectRetiredLock } from './files.js'
import { validate } from './model.js'
import { source, tokens, transitions } from './assets.js'
import { icons } from './icons.js'
import { pageLayout, shellLayout, layoutCSS } from './layout.js'
import { scan } from './scan.js'

export { inspect, fixes } from './ast.js'
export { repair } from './scan.js'
export { rowSpans, validate } from './model.js'
export { pageLayout } from './layout.js'
export type { Project, Page, Row } from './model.js'

type Options = { registry?: string; restore?: string[] }
const record = '.ui-manager/lock.json'

function prepare(root: string, options: Options, strict: boolean) {
  rejectRetiredLock(root)
  const file = inside(root, '.ui-manager.json')
  const raw = readFileSync(file, 'utf8')
  const project = validate(root, JSON.parse(raw))
  const assets = source(root, options.registry, project.assetOverrides)
  const {names, hashes, pending, findings, props} = scan(root, project, strict)
  const rows = project.pages.flatMap(page => Object.values(page.regions).flat())
  for (const block of rows.flatMap(row => row.blocks)) if (block.icon) names.add(block.icon)
  const pages = project.pages.map(p => [p.id + '.layout.vue',pageLayout(p)])
  const data: Record<string,string> = {
    'app-shell.layout.vue':shellLayout(project), ...Object.fromEntries(pages),
    'tokens.css':tokens(project,assets.json), 'layout.css':layoutCSS(project.pages, project.appShell.navigation),
    ...transitions(project,assets.json), ...icons(project,names,assets),
  }
  const files = Object.fromEntries(Object.entries(data).map(([name, body]) => {
    const value = stamped(name, body)
    if (name.endsWith('.vue')) inspect(value, name)
    if (name.endsWith('.css')) transform({filename:name, code:Buffer.from(value)})
    return [name,value]
  }))
  hashes.set(file, digest(raw))
  assets.hashes.forEach((hash, name) => hashes.set(name,hash))
  const snapshot = assets.snapshot()
  return {files, pending, findings, props, hashes, snapshot}
}

function assertFresh(hashes: Map<string,string>) {
  for (const [file, expected] of hashes) {
    if (digest(readFileSync(file)) !== expected) throw new Error('Input changed: ' + file)
  }
}
function verifyLock(root: string, prepared: ReturnType<typeof prepare>) {
  const path = inside(root,record)
  if (!existsSync(path)) throw new Error('Missing project lock; run lock after review')
  const body = readFileSync(path, 'utf8')
  const input = JSON.parse(body)
  if (JSON.stringify(input) !== JSON.stringify(prepared.snapshot)) throw new Error('Project lock mismatch: review asset revisions')
  prepared.hashes.set(path,digest(body))
}

export function snapshot(directory: string, options: Options = {}) {
  const result = prepare(resolve(directory), options, false)
  assertFresh(result.hashes)
  return result.snapshot
}

export function lock(directory: string, options: Options = {}) {
  const root = resolve(directory)
  const path = inside(root, record)
  const {snapshot, hashes} = prepare(root, options, false)
  assertFresh(hashes)
  if (existsSync(path)) {
    if (JSON.stringify(JSON.parse(readFileSync(path, 'utf8'))) === JSON.stringify(snapshot)) return snapshot
    throw new Error('Existing project lock differs: back it up and review changes first')
  }
  mkdirSync(inside(root,'.ui-manager'), {recursive:true})
  exclusive(path, JSON.stringify(snapshot,null,2) + '\n')
  return snapshot
}

export function build(directory: string, options: Options = {}) {
  const root = resolve(directory)
  const prepared = prepare(root, options, false)
  verifyLock(root, prepared)
  const {files, pending, hashes, props, findings} = prepared
  const changed = commitBatch(root, files, options.restore ?? [], () => assertFresh(hashes))
  return {changed, pending, props, findings}
}

export function check(directory: string, options: Options = {}) {
  const root = resolve(directory)
  const prepared = prepare(root, options, true)
  verifyLock(root, prepared)
  const {files, pending, hashes, props, findings} = prepared
  for (const [file, value] of Object.entries(files)) {
    const path = inside(root,'src/ui-gen/' + file)
    if (!existsSync(path) || digest(readFileSync(path)) !== digest(value)) throw new Error('Generated drift: ' + file)
  }
  const manifest = JSON.parse(readFileSync(inside(root,'.ui-manager/generated.json'),'utf8'))
  if (Object.keys(manifest).length !== Object.keys(files).length ||
    Object.entries(files).some(([k,v]) => manifest[k] !== digest(v))) throw new Error('Generated manifest drift')
  assertFresh(hashes)
  return {pending, props, findings}
}
