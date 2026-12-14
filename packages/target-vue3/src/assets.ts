import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { digest, inside } from './files.js'
import { slug, type Project } from './model.js'

const localRegistry = fileURLToPath(new URL('../registry/core/shared/', import.meta.url))
export const defaultRegistry = process.env.UI_MANAGER_REGISTRY ?? (existsSync(localRegistry)
  ? localRegistry : fileURLToPath(new URL('../../../registry/core/shared/', import.meta.url)))
export type ReadAsset = ReturnType<typeof source>['json']
export function source(root: string, registry: string = defaultRegistry) {
  const hashes = new Map<string, string>()
  const reads = new Map<string, {path: string; version: string; sha256: string}>()
  function read(file: string, rawVersion?: string) {
    const local = inside(root, '.ui-manager/overrides/' + file)
    const override = file !== 'runtime/engine.json' && existsSync(local)
    // A cached release is not a source of designs. Only explicitly local
    // project overrides may supply a palette, transition or custom glyph.
    if (!override && file !== 'runtime/engine.json' && !/^icons\/(?:licenses\/)?(?:lucide|tabler|heroicons|ph)(?:\.index\.json|\.txt)$/.test(file)) {
      throw new Error('Unavailable project asset: ' + file + '. Existing lock and generated files left unchanged.')
    }
    const path = override ? local : inside(registry, file)
    if (!existsSync(path)) throw new Error('Missing asset: ' + file)
    const bytes = readFileSync(path)
    const value = bytes.toString('utf8')
    const version = rawVersion ?? JSON.parse(value).version
    if (typeof version !== 'string' || !version) throw new Error('Missing revision: ' + file)
    const sha256 = digest(bytes)
    hashes.set(path, sha256)
    reads.set(file, {path:(override ? 'overrides/' : '') + file, version, sha256})
    return value
  }
  function json<T>(file: string): T {
    const asset = JSON.parse(read(file))
    if (asset.schemaVersion !== 1) throw new Error('Unsupported asset version: ' + file)
    return asset as T
  }
  function snapshot() {
    return {schemaVersion:1, target:{id:'@ui-manager/target-vue3',version:'0.1.0'},
      ...(process.env.UI_MANAGER_ASSET_VERSION ? {release:process.env.UI_MANAGER_ASSET_VERSION} : {}),
      assets:[...reads.keys()].sort().map(k => reads.get(k)!)}
  }
  return {read, json, snapshot, hashes}
}

type Colors = Record<string, string>
type Palette = {modes: {light: Colors; dark: Colors}}
type Scale = {bodyPx: number; lineHeight: number; auxiliaryPx: number; heading: string}
type Typography = {fonts:{sans:string;mono:string}; scales:Record<string,Scale>; density:Record<string,number>}
type Springs = {scales:Record<string,{variable:string;durationMs:number}>}

function neutral(role:string) {
  if (role==='text-inverse') return 'HighlightText'
  if (role==='brand' || role==='brand-hover') return 'Highlight'
  if (role.startsWith('border-')) return 'ButtonBorder'
  if (role.startsWith('bg-') || role.endsWith('-subtle')) return 'Canvas'
  return 'CanvasText'
}
function colors(entries: Colors, system:boolean) {
  if (Object.keys(entries).length !== 22) throw new Error('Expected 22 color slots')
  return Object.keys(entries).sort().map(k => {
    slug(k)
    const hex = entries[k]!
    if (!system && !/^#[a-f0-9]{6}$/i.test(hex)) throw new Error('Invalid palette value for ' + k)
    return '  --ui-' + k + ': ' + hex + ';'
  }).join('\n')
}
export function tokens(project: Project, json: ReadAsset) {
  const engine=json<{colors:{slots:string[]};typography:Typography;motion:Springs}>('runtime/engine.json')
  const system=project.palette.preset==='runtime-neutral'
  const builtin=Object.fromEntries(engine.colors.slots.map(key=>[key,neutral(key)]))
  const modes=system ? {light:builtin,dark:builtin} : json<Palette>('palettes/' + project.palette.preset + '.palette.json').modes
  const type=engine.typography
  const {scales}=engine.motion
  const t = type.scales[project.typographyScale]
  const density = type.density[project.density]
  if (!t || !density) throw new Error('Unknown typography scale or density')
  const metrics = [type.fonts.sans, type.fonts.mono, t.heading]
  if (metrics.some(s => /[;{}<>]|url\s*\(/i.test(s))) throw new Error('Invalid font value')
  const springs = Object.values(scales).map(v => {
    if (!/^--ui-spring-(sm|md|lg)$/.test(v.variable) || !Number.isFinite(v.durationMs)) throw new Error('Invalid spring')
    return '  ' + v.variable + ': ' + v.durationMs + 'ms;'
  })
  return [
    ':root {', colors(modes.light,system), ...springs,
    '  --ui-font: ' + type.fonts.sans + ';', '  --ui-mono: ' + type.fonts.mono + ';',
    '  --ui-body: ' + t.bodyPx / 16 + 'rem;', '  --ui-leading: ' + Number(t.lineHeight) + ';',
    '  --ui-heading: ' + t.heading + ';', '  --ui-caption: ' + t.auxiliaryPx / 16 + 'rem;',
    '  --ui-gap: ' + density + 'rem;', '  color-scheme: light;', '}',
    ':root[data-theme="dark"] {', colors(modes.dark,system), '  color-scheme: dark;', '}',
  ].join('\n')
}

type Phase = {durationMs:number; xPx:number; yPx:number; fromOpacity:number; toOpacity:number}
type Pair = {enter:Phase;leave:Phase}
type Transition = Pair & {id:string;backward?:Pair}

function frame(name: string, phase: Phase, direction: string, side: 'enter'|'leave', disable: boolean) {
  const {durationMs, xPx, yPx, fromOpacity, toOpacity} = phase
  if (![durationMs,xPx,yPx,fromOpacity,toOpacity].every(Number.isFinite)) throw new Error('Invalid motion phase: ' + name)
  const prefix = direction + '.' + name + '-' + side
  const opacity = side === 'enter' ? fromOpacity : toOpacity
  const position = side === 'enter' ? 'from' : 'to'
  const duration = disable ? 0 : Math.min(450, Math.max(0, durationMs))
  const transform = disable ? 'none' : 'translate(' + xPx + 'px,' + yPx + 'px)'
  return [
    prefix + '-active { transition-property:opacity,transform; transition-duration:' + duration + 'ms; transition-timing-function:ease-out; }',
    prefix + '-' + position + ' { opacity:' + (disable ? 1 : opacity) + '; transform:' + transform + '; }',
    '@media (prefers-reduced-motion:reduce) { ' + prefix + '-active, ' + prefix + '-' + position +
      ' { transition:none; transform:none; opacity:1; } }',
  ].join('\n')
}
export function transitions(project: Project, json: ReadAsset) {
  const {defaults, overrides} = project.routeTransitions
  const refs = [...new Set([...Object.values(defaults), ...overrides.map(x => x.preset)])].sort()
  const css = refs.flatMap(name => {
    slug(name)
    if (name==='none') return []
    const spec = json<Transition>('transitions/' + name + '.transition.json')
    if (spec.id !== name) throw new Error('Unexpected transition: ' + name)
    const pairs: [string,Pair][] = [['', spec]]
    if (spec.backward) pairs.push(['[data-dir="backward"] ', spec.backward])
    return pairs.flatMap(([direction, pair]) => (['enter','leave'] as const).map(side =>
      frame(name, pair[side], direction, side, project.motionLevel === 'none')))
  })
  return {
    'transitions.css':css.join('\n'),
    'motion.d.ts':'export type MotionPreset = ' + refs.map(x => JSON.stringify(x)).join(' | '),
  }
}
