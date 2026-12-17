import { lstatSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { inside } from './files.js'

type Action = { target: string; params?: Record<string, string> }
export type Block = { id: string; component: string; span: number; label?: string; icon?: string; interactions?: Action[] }
export type Row = { grid: string; columns?: string[]; tabletGrid?: string; mobileGrid?: string; blocks: Block[] }
export type Page = {
  id: string; title: string; view: string; route: string; parentPageId?: string
  bindingPending?: boolean
  layoutMode?: 'document' | 'workbench'
  regions: Record<string, Row[]>; overlays: { id: string; component: string }[]
  shellMode: 'default' | 'bare' | 'focused'
}
export type Project = {
  schemaVersion: number
  target: string
  pages: Page[]
  sharedStyles?: string[]
  palette: {preset: string}
  assetOverrides?: {kind:string; id:string; pack:string; version:string; private?:boolean; schemaVersion:number}[]
  typographyScale: string
  density: string
  motionLevel: string
  icons: {pack: string; demo?: boolean; strokeWidth?: number; candidates?: string[]}
  appShell: {
    blueprint: string; persistentSlots: string[]
    navigation: {id: string; label: string; route: string; group?: string}[]
  }
  routeTransitions: {
    defaults: {sibling: string; drillDown: string; shellSwitch: string}
    overrides: {from: string; to: string; preset: string}[]
  }
}

export function slug(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length > 120 || !/^[a-z][a-z0-9-]*$/.test(value)) {
    throw new Error('Invalid identifier: ' + String(value))
  }
}
function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length) throw new Error('Duplicate ' + label)
}
/** Every grid the published project schema accepts, in schema order. */
const grids = ['12','6+6','8+4','4+8','3+9','9+3','4+4+4','3+6+3'] as const
function widths(grid: string) {
  if (!(grids as readonly string[]).includes(grid)) throw new Error('Invalid grid ' + grid)
  return grid.split('+').map(Number)
}
export function rowSpans(row: Pick<Row, 'grid'|'tabletGrid'|'mobileGrid'>, viewport: number) {
  const desktop = widths(row.grid)
  const middle = desktop.every(span => span <= 6) ? '6+6' : '12'
  const tablet = widths(row.tabletGrid === undefined ? middle : row.tabletGrid)
  const mobile = widths(row.mobileGrid === undefined ? '12' : row.mobileGrid)
  if (viewport >= 1024) return desktop
  const pattern = viewport < 640 ? mobile : tablet
  return desktop.map((_, i) => {
    const col = i % pattern.length
    if (i === desktop.length - 1) return 12 - pattern.slice(0,col).reduce((sum,n) => sum+n,0)
    return pattern[col]!
  })
}
export function slotIds(page: Page) {
  const blocks = Object.values(page.regions).flat().flatMap(row => row.blocks)
  return [...blocks, ...page.overlays].map(block => block.id)
}
const blockedFolder = /^(?:node_modules|vendor|dist|build|target|out|coverage|__pycache__|__tests__|cache|tmp|temp|secrets?|private|credentials|keys|certs|backups?|logs|profiles|storage|artifacts|data-cache|ui-gen)$/i
const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
export function sourceFolder(name: string) {
  return !name.startsWith('.') && !name.startsWith('$') && !name.endsWith('.') &&
    !device.test(name) && !blockedFolder.test(name)
}
export function vueView(view: string) {
  if (typeof view !== 'string' || !/^(?:src\/(?!ui-gen\/)(?!.*\.\.)(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*|(?:app\/)?(?:[Aa]pp|pages\/(?:[A-Za-z0-9_-]+\/){0,4}[A-Za-z0-9_-]+))\.vue$/.test(view)) return false
  const parts = view.split('/')
  return !device.test(parts.pop()!) && parts.every(part =>
    sourceFolder(part) && (parts[0] === 'src' || part.toLowerCase() !== 'components'))
}

// Imported pages outside src are explicit, existing inputs only. Verify a
// local manifest without consulting a package manager or evaluating config.
export function adoptionManifest(root: string) {
  const folder = resolve(root)
  if (process.platform === 'win32' && !/^[a-z]:\\/i.test(folder)) throw new Error('Expected local Vue project')
  for (let dir = folder; dir !== dirname(dir); dir = dirname(dir)) {
    if (lstatSync(dir).isSymbolicLink()) throw new Error('Linked project root')
  }
  const path = inside(root, 'package.json')
  const stat = lstatSync(path, {throwIfNoEntry:false})
  if (!stat?.isFile() || stat.size > 1024 * 1024) throw new Error('Expected local Vue package.json')
  const raw = readFileSync(path)
  const manifest = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
  const keys = [manifest?.dependencies,manifest?.devDependencies].flatMap(supportedKeys)
  const supported = keys.length > 0
  const nuxt = keys.includes('nuxt')
  if (!supported) throw new Error('Declare Vue 3 or Nuxt 3/4 before importing a page')
  return {path,raw,nuxt}
}

function supportedKeys(deps:Record<string,unknown> | undefined) {
  if (!deps) return []
  return ['vue','nuxt'].filter(key => {
    if (!Object.hasOwn(deps,key)) return false
    const version = deps[key]
    if (typeof version !== 'string' || !/^[~^]?[34](?:\.(?:[0-9]+|x|\*)){0,2}(?:-[a-zA-Z0-9.-]+)?$/.test(version)
      || (key === 'vue' && !/^[~^]?3/.test(version))) throw new Error('Unsupported Vue or Nuxt declaration')
    return true
  })
}

function caption(value: unknown, limit: number, field: string) {
  if (value === undefined) return
  if (typeof value !== 'string' || !value.trim() || /[<>{}\p{Cc}]/u.test(value) || [...value].length > limit)
    throw new Error('Invalid ' + field)
}

export function checkLayoutMode(mode: unknown) {
  if (mode !== undefined && mode !== 'document' && mode !== 'workbench')
    throw new Error('Invalid layoutMode')
}

function checkPage(root: string, page: Page, project: Project) {
  slug(page.id)
  checkLayoutMode(page.layoutMode)
  if (page.id === 'app-shell') throw new Error('Reserved page name: app-shell')
  const view = inside(root, page.view)
  if (!page.view.startsWith('src/')) {
    const stat = lstatSync(view, {throwIfNoEntry:false})
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('Missing or oversized Vue entry: ' + page.view)
  }
  if (!/^\/[\w:/-]*$/.test(page.route)) throw new Error('Invalid route: ' + page.route)
  const regions = regionEntries(page)
  const slots = slotIds(page)
  slots.forEach(slug)
  unique(slots, 'slot ID in ' + page.id)
  const path = new Set([page.id])
  let ancestor = page.parentPageId
  while (ancestor) {
    const parent = project.pages.find(p => p.id === ancestor)
    if (!parent || path.has(ancestor)) throw new Error('Missing or circular parent: ' + ancestor)
    path.add(ancestor)
    ancestor = parent.parentPageId
  }
  for (const [,rows] of regions) rows.forEach(row => checkRow(page, project, row))
}

export function regionEntries({regions}:Page) {
  if (!regions || typeof regions !== 'object' || Array.isArray(regions)
    || ![Object.prototype,null].includes(Object.getPrototypeOf(regions))) throw new Error('Invalid page regions')
  const entries = Object.entries(regions)
  if (!entries.length) throw new Error('Missing page regions')
  for (const [name,rows] of entries) {
    slug(name)
    if (!Array.isArray(rows) || !rows.length) throw new Error('Invalid region rows: ' + name)
  }
  return entries
}

const track = /^(?:\d+(?:\.\d+)?(?:px|rem)|[1-9]\d*fr|minmax\((?:0|\d+(?:\.\d+)?(?:px|rem)),(?:1fr|\d+(?:\.\d+)?(?:px|rem))\))$/
export function checkColumns({columns,blocks}:Row) {
  if (columns === undefined) return
  if (!Array.isArray(columns) || columns.length < 1 || columns.length > 4 || columns.length !== blocks.length
    || columns.some(value => typeof value !== 'string' || !track.test(value))) throw new Error('Invalid row columns')
}

function checkRow(page: Page, project: Project, row: Row) {
  checkColumns(row)
  const pattern = rowSpans(row,1024)
  if (pattern.length !== row.blocks.length || pattern.some((n,i) => row.blocks[i]?.span !== n)) {
    throw new Error(page.id + ': inconsistent grid spans')
  }
  for (const {icon, label} of row.blocks) {
    caption(label, 80, 'block label')
    if (icon !== undefined && (typeof icon !== 'string' || !/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]{0,95}$/.test(icon) ||
      ![project.icons.pack,'custom'].includes(icon.split(':')[0]!))) throw new Error('Invalid block icon reference')
  }
  for (const action of row.blocks.flatMap(b => b.interactions ?? [])) {
    const [kind, id, extra] = action.target.split(':')
    if (extra || !id) throw new Error('Invalid action: ' + action.target)
    if (kind === 'overlay' && page.overlays.some(o => o.id === id)) continue
    const target = project.pages.find(p => p.id === id)
    if (kind !== 'route' || !target) throw new Error('Unknown target: ' + action.target)
    const missing = Array.from(target.route.matchAll(/:(\w+)/g), match => match[1]!).find(name => !action.params?.[name])
    if (missing) throw new Error('Missing route parameter: ' + missing)
  }
}
export function validate(root: string, data: unknown) {
  const project = data as Project
  if (project?.schemaVersion !== 1 || project.target !== 'vue3' || !Array.isArray(project.pages)
    || !project.pages.length) throw new Error('Unsupported project version, target or pages')
  if (project.sharedStyles !== undefined) {
    const path = /^src\/(?![uU][iI]-[gG][eE][nN]\/)(?!.*\.\.)(?:[^/\\:\x00-\x1f\x7f-\x9f]+(?<![. ])\/)*[^/\\:\x00-\x1f\x7f-\x9f]+\.(?:css|scss|less)$/
    if (!Array.isArray(project.sharedStyles) || project.sharedStyles.some(p => typeof p !== 'string' || !path.test(p)))
      throw new Error('Invalid sharedStyles path')
    unique(project.sharedStyles,'sharedStyles path')
  }
  unique(project.pages.map(p => p.id), 'page ID')
  unique(project.pages.map(p => p.route.replace(/:\w+/g, ':').toLowerCase()), 'route')
  if (project.pages.some(p => !vueView(p.view) || (p.bindingPending !== undefined && typeof p.bindingPending !== 'boolean'))) throw new Error('Invalid view path')
  unique(project.pages.map(p => p.view.toLowerCase()), 'view')
  if (project.pages.some(p => !p.view.startsWith('src/'))) adoptionManifest(root)
  project.pages.forEach(p => checkPage(root, p, project))
  const {blueprint, navigation, persistentSlots} = project.appShell
  slug(blueprint)
  persistentSlots.forEach(slug)
  unique(['default', ...persistentSlots], 'persistent slot')
  navigation.forEach(nav => {
    slug(nav.id)
    caption(nav.group, 64, 'navigation group')
    if (!project.pages.some(p => p.route === nav.route)) throw new Error('Unknown route: ' + nav.route)
    if (typeof nav.label !== 'string' || /[<>{}]/.test(nav.label)) throw new Error('Invalid navigation label')
  })
  unique(navigation.map(n => n.id), 'nav ID')
  for (const o of project.routeTransitions.overrides) {
    if (![o.from, o.to].every(id => project.pages.some(p => p.id === id))) throw new Error('Unknown transition route')
  }
  slug(project.palette.preset)
  slug(project.icons.pack)
  return project
}
