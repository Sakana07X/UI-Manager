import { lstatSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { inside } from './files.js'

type Action = { target: string; params?: Record<string, string> }
export type Block = { id: string; component: string; span: number; icon?: string; interactions?: Action[] }
export type Row = { grid: string; tabletGrid?: string; mobileGrid?: string; blocks: Block[] }
export type Page = {
  id: string; title: string; view: string; route: string; parentPageId?: string
  bindingPending?: boolean
  regions: Record<string, Row[]>; overlays: { id: string; component: string }[]
  shellMode: 'default' | 'bare' | 'focused'
}
export type Project = {
  schemaVersion: number
  target: string
  pages: Page[]
  palette: {preset: string}
  typographyScale: string
  density: string
  motionLevel: string
  icons: {pack: string; demo?: boolean; strokeWidth?: number; candidates?: string[]}
  appShell: {
    blueprint: string; persistentSlots: string[]
    navigation: {id: string; label: string; route: string}[]
  }
  routeTransitions: {
    defaults: {sibling: string; drillDown: string; shellSwitch: string}
    overrides: {from: string; to: string; preset: string}[]
  }
}

export function slug(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]*$/.test(value)) {
    throw new Error('Invalid identifier: ' + String(value))
  }
}
function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length) throw new Error('Duplicate ' + label)
}
function widths(grid: string) {
  if (!/^(12|6\+6|8\+4|4\+4\+4)$/.test(grid)) throw new Error('Invalid grid ' + grid)
  return grid.split('+').map(Number)
}
export function rowSpans(row: Pick<Row, 'grid'|'tabletGrid'|'mobileGrid'>, viewport: number) {
  const desktop = widths(row.grid)
  if (viewport >= 1024) return desktop
  const middle = row.grid === '4+4+4' || row.grid === '6+6' ? '6+6' : '12'
  const pattern = widths(viewport < 640 ? row.mobileGrid ?? '12' : row.tabletGrid ?? middle)
  return desktop.map((_, i) => {
    const col = i % pattern.length
    if (desktop.length - i === 1 && col === 0) return 12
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
  let supported = false
  let nuxt = false
  for (const deps of [manifest?.dependencies,manifest?.devDependencies]) {
    if (!deps) continue
    for (const key of ['vue','nuxt']) {
      if (!Object.hasOwn(deps,key)) continue
      const version = deps[key]
      if (typeof version !== 'string' || !/^[~^]?[34](?:\.(?:[0-9]+|x|\*)){0,2}(?:-[a-zA-Z0-9.-]+)?$/.test(version)
        || (key === 'vue' && !/^[~^]?3/.test(version))) throw new Error('Unsupported Vue or Nuxt declaration')
      supported = true
      if (key === 'nuxt') nuxt = true
    }
  }
  if (!supported) throw new Error('Declare Vue 3 or Nuxt 3/4 before importing a page')
  return {path,raw,nuxt}
}

function checkPage(root: string, page: Page, project: Project) {
  slug(page.id)
  if (page.id === 'app-shell') throw new Error('Reserved page name: app-shell')
  const view = inside(root, page.view)
  if (!page.view.startsWith('src/')) {
    const stat = lstatSync(view, {throwIfNoEntry:false})
    if (!stat?.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('Missing or oversized Vue entry: ' + page.view)
  }
  if (!/^\/[\w:/-]*$/.test(page.route)) throw new Error('Invalid route: ' + page.route)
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
  for (const [id, rows] of Object.entries(page.regions)) {
    slug(id)
    rows.forEach(row => checkRow(page, project, row))
  }
}
function checkRow(page: Page, project: Project, row: Row) {
  const pattern = widths(row.grid)
  if (pattern.length !== row.blocks.length || pattern.some((n,i) => row.blocks[i]?.span !== n)) {
    throw new Error(page.id + ': inconsistent grid spans')
  }
  for (const {icon} of row.blocks) {
    if (icon !== undefined && (typeof icon !== 'string' || !/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]{0,95}$/.test(icon) ||
      ![project.icons.pack,'custom'].includes(icon.split(':')[0]!))) throw new Error('Invalid block icon reference')
  }
  for (const action of row.blocks.flatMap(b => b.interactions ?? [])) {
    const [kind, id, extra] = action.target.split(':')
    if (extra || !id) throw new Error('Invalid action: ' + action.target)
    if (kind === 'overlay' && page.overlays.some(o => o.id === id)) continue
    const target = project.pages.find(p => p.id === id)
    if (kind !== 'route' || !target) throw new Error('Unknown target: ' + action.target)
    const params = target.route.matchAll(/:(\w+)/g)
    for (const [, name] of params) {
      if (!action.params?.[name!]) throw new Error('Missing route parameter: ' + name)
    }
  }
}
export function validate(root: string, data: unknown) {
  const project = data as Project
  if (project?.schemaVersion !== 1 || project.target !== 'vue3' || !Array.isArray(project.pages)
    || !project.pages.length) throw new Error('Unsupported project version, target or pages')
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
