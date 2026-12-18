import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { digest, inside } from './files.js'
import { slug, type Project } from './model.js'

export function parseTargetVersion(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid Vue target version')
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value)) throw new Error('Invalid Vue target version')
  const parts = value.split('.').map(Number)
  const oversized = parts.some(part => part > 4294967295)
  if (oversized || parts.every(part => part === 0)) throw new Error('Invalid Vue target version')
  return value
}
const targetVersion = parseTargetVersion(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
const localRegistry = fileURLToPath(new URL('../registry/core/shared/', import.meta.url))
export const defaultRegistry = process.env.UI_MANAGER_REGISTRY ?? (existsSync(localRegistry)
  ? localRegistry : fileURLToPath(new URL('../../../registry/core/shared/', import.meta.url)))
export type ReadAsset = ReturnType<typeof source>['json']
function inlinePalette(file:string, overrides: NonNullable<Project['assetOverrides']>) {
  const match = /^palettes\/(local-[a-z][a-z0-9-]*)\.palette\.json$/.exec(file)
  if (!match) return
  const selected = overrides.filter(a => a.kind === 'palette' && a.id === match[1])
  const asset = selected[0]
  if (!asset) return
  if (selected.length !== 1 || asset.pack !== 'local' || asset.private === true ||
      typeof asset.version !== 'string' || !asset.version) throw new Error('Invalid inline palette')
  return asset
}

export function source(root: string, registry: string = defaultRegistry, overrides: Project['assetOverrides'] = []) {
  const hashes = new Map<string, string>()
  const reads = new Map<string, {path: string; version: string; sha256: string}>()
  function read(file: string, rawVersion?: string) {
    const asset = inlinePalette(file, overrides)
    if (asset) {
      const value = JSON.stringify(asset)
      reads.set(file, {path:'inline/'+file, version:asset.version, sha256:digest(value)})
      return value
    }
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
    return {schemaVersion:1, target:{id:'@ui-manager/target-vue3',version:targetVersion},
      ...(process.env.UI_MANAGER_ASSET_VERSION ? {release:process.env.UI_MANAGER_ASSET_VERSION} : {}),
      assets:[...reads.keys()].sort().map(k => reads.get(k)!)}
  }
  return {read, json, snapshot, hashes}
}

type Colors = Record<string, string>
type Themes = {light: Colors; dark: Colors}
type Palette = {achromatic?:boolean; modes: Themes; extras?: Partial<Themes>}
type ColorSpec = {slots:string[]; presets?:Record<string,Palette>}
type Scale = {bodyPx: number; lineHeight: number; auxiliaryPx: number; heading: string}
type Typography = {fonts:{sans:string;mono:string}; scales:Record<string,Scale>; density:Record<string,number>}
type Springs = {levels:Record<string,object>; scales:Record<string,{variable:string;durationMs:number}>}

function neutral(role:string) {
  if (role==='text-inverse') return 'HighlightText'
  if (role==='brand' || role==='brand-hover') return 'Highlight'
  if (role.startsWith('border-')) return 'ButtonBorder'
  if (role.startsWith('bg-') || role.endsWith('-subtle')) return 'Canvas'
  return 'CanvasText'
}
function luminance(hex: string) {
  const channel = (i:number) => {
    const v = parseInt(hex.slice(i,i+2),16) / 255
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  }
  return .2126 * channel(1) + .7152 * channel(3) + .0722 * channel(5)
}

function validateContrast(entries: Colors, achromatic?:boolean) {
  if (achromatic === true && Object.values(entries).some(hex => !/^#(..)\1\1$/i.test(hex)))
    throw new Error('Non-neutral palette')
  const pair = (fg:string, bg:string, minimum:number) => {
    const a = luminance(entries[fg]!) + .05
    const b = luminance(entries[bg]!) + .05
    if (Math.max(a,b) / Math.min(a,b) < minimum) throw new Error('Insufficient contrast: ' + fg + ' on ' + bg)
  }
  for (const bg of ['bg-canvas','bg-surface','bg-elevated','bg-subtle','brand-subtle']) {
    for (const fg of ['text-primary','text-secondary','text-muted']) pair(fg,bg,4.5)
    for (const fg of ['border-default','border-strong']) pair(fg,bg,3)
  }
  for (const role of ['success','warning','danger','info']) pair(role,role+'-subtle',4.5)
  for (const bg of ['brand','brand-hover']) pair('text-inverse',bg,4.5)
}

function colors(entries: Colors, slots:string[], system:boolean) {
  if (Object.keys(entries).length !== 22 || new Set(slots).size !== 22 || slots.length !== 22)
    throw new Error('Expected 22 color slots')
  return slots.toSorted().map(k => {
    slug(k)
    const hex = entries[k]!
    if (typeof hex !== 'string' || (!system && !/^#[a-f0-9]{6}$/i.test(hex))) throw new Error('Invalid palette value for ' + k)
    return '  --ui-' + k + ': ' + hex + ';'
  }).join('\n')
}
function extraNames(extras: Palette['extras'], slots:string[]) {
  if (extras === undefined) return []
  if (!extras || typeof extras !== 'object' || Array.isArray(extras)
      || Object.keys(extras).some(k => k !== 'light' && k !== 'dark')) throw new Error('Invalid palette extras')
  const reserved = new Set([...slots,'font','mono','body','leading','heading','caption','gap'])
  const keys = (mode:Colors = {}) => {
    if (!mode || typeof mode !== 'object' || Array.isArray(mode)) throw new Error('Invalid extras mode')
    const names = Object.keys(mode).sort()
    if (names.length > 16) throw new Error('Too many extra colors')
    for (const name of names) {
      const value = mode[name]
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(name) || name.startsWith('spring-') || reserved.has(name)
        || typeof value !== 'string' || !/^#[a-f0-9]{6}$/i.test(value)) throw new Error('Invalid extra color')
    }
    return names
  }
  const names = keys(extras.light)
  if (names.join() !== keys(extras.dark).join()) throw new Error('Mismatched extra colors')
  return names
}
function springs({scales,levels}:Springs, level:string) {
  if (typeof level !== 'string' || !Object.hasOwn(levels,level) || !levels[level]
    || typeof levels[level] !== 'object' || Array.isArray(levels[level])) throw new Error('Unknown motion level')
  let active = false
  const declarations = ['sm','md','lg'].map((size,i) => {
    const spring = scales[size]
    if (!spring || spring.variable !== '--ui-spring-' + size || !Number.isSafeInteger(spring.durationMs)
      || spring.durationMs < 0) throw new Error('Invalid spring')
    const enabled = level !== 'none' && spring.durationMs > 0
    active ||= enabled
    const ms = level === 'expressive' ? [180,240,320][i]! : spring.durationMs
    return '  ' + spring.variable + ': ' + (enabled ? Math.min(450,ms) : 0) + 'ms;'
  })
  return {declarations,active}
}

export function tokens(project: Project, json: ReadAsset) {
  const engine=json<{colors:ColorSpec;typography:Typography;motion:Springs}>('runtime/engine.json')
  const {slots,presets} = engine.colors
  const id = project.palette.preset
  const system = id === 'runtime-neutral'
  const preset = presets && Object.hasOwn(presets,id) ? presets[id] : undefined
  const fallback = Object.fromEntries(slots.map(key=>[key,neutral(key)]))
  const palette = system ? undefined : preset ?? json<Palette>('palettes/'+id+'.palette.json')
  const modes = palette ? palette.modes : {light:fallback,dark:fallback}
  const names = extraNames(palette?.extras,slots)
  const extra = (theme?:keyof Themes) => names.map(name =>
    '  --ui-' + name + ': ' + (theme ? palette!.extras![theme]![name] : neutral(name)) + ';')
  const mode = (entries:Colors) => {
    const declarations = colors(entries,slots,system)
    if (palette) validateContrast(entries,palette.achromatic)
    return declarations
  }
  const type=engine.typography
  const t = type.scales[project.typographyScale]
  const density = type.density[project.density]
  if (!t || !density) throw new Error('Unknown typography scale or density')
  const metrics = [type.fonts.sans, type.fonts.mono, t.heading]
  if (metrics.some(s => /[;{}<>]|url\s*\(/i.test(s))) throw new Error('Invalid font value')
  const motion = springs(engine.motion,project.motionLevel)
  return [
    ':root {', mode(modes.light), ...extra('light'), ...motion.declarations,
    '  --ui-font: ' + type.fonts.sans + ';', '  --ui-mono: ' + type.fonts.mono + ';',
    '  --ui-body: ' + t.bodyPx / 16 + 'rem;', '  --ui-leading: ' + Number(t.lineHeight) + ';',
    '  --ui-heading: ' + t.heading + ';', '  --ui-caption: ' + t.auxiliaryPx / 16 + 'rem;',
    '  --ui-gap: ' + density + 'rem;', '  color-scheme: light;', '}',
    ':root[data-theme="dark"] {', mode(modes.dark), ...extra('dark'), '  color-scheme: dark;', '}',
    ...(!system ? ['@media (forced-colors: active) {', ':root, :root[data-theme="dark"] {',
      colors(fallback,slots,true), ...extra(), '}', '}'] : []),
    ...(motion.active ? ['@media (prefers-reduced-motion: reduce) {',
      ':root {', ...springs(engine.motion,'none').declarations, '}', '}'] : []),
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
