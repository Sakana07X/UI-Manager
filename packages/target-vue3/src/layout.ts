import { checkColumns, checkLayoutMode, regionEntries, rowSpans, type Page, type Project, type Row } from './model.js'

function renderRow(row: Row) {
  checkColumns(row)
  const mobile = rowSpans(row, 375)
  const tablet = rowSpans(row, 768)
  const blocks = row.blocks.map(({id, span, icon}, i) => {
    if (icon !== undefined && !/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]{0,95}$/.test(icon)) throw new Error('Invalid block icon')
    const leading = icon ? `<svg aria-hidden="true" focusable="false" width="1em" height="1em" data-ui-icon="${icon}"><use :href="iconSprite + '#${icon}'" /></svg>` : ''
    const style = '--desk:' + span + ';--tablet:' + tablet[i] + ';--phone:' + mobile[i]
    return '      <div class="ui-block" data-slot="' + id + '" style="' + style + '"' +
      ' :class="slotClass?.[\'' + id + '\']">' + leading + '<slot name="' + id + '" /></div>'
  })
  const start = row.columns
    ? '    <div class="ui-row ui-row--tracks" style="--ui-cols:' + row.columns.join(' ') + '">'
    : '    <div class="ui-row">'
  return [start, ...blocks, '    </div>'].join('\n')
}
function marked(page:Page) {
  return Object.keys(page.regions).some(name => name !== 'main')
}

export function pageLayout(page: Page) {
  checkLayoutMode(page.layoutMode)
  const mode = page.layoutMode === 'workbench' ? ' data-layout-mode="workbench"' : ''
  const entries = regionEntries(page)
  const wrap = marked(page)
  const regions = entries.flatMap(([name,rows]) => {
    const body = rows.map(renderRow)
    if (!wrap) return body
    return ['    <section class="ui-region" data-region="' + name + '">', ...body, '    </section>']
  })
  const overlays = page.overlays.map(({id}) =>
    '    <div data-overlay="' + id + '" data-mobile="bottom-sheet"><slot name="' + id + '" /></div>')
  return [
    '<script setup lang="ts">',
    ...(Object.values(page.regions).flat().some(r => r.blocks.some(b => b.icon))
      ? ["const iconSprite = new URL('./icons-sprite.svg?no-inline', import.meta.url).href"] : []),
    'defineProps<{slotClass?: Record<string,string>}>()',
    '</script>',
    '<template>',
    '  <div class="ui-page" data-page="' + page.id + '"' + mode + '>',
    ...regions, ...overlays, '  </div>', '</template>',
  ].join('\n')
}
function routeMotion(project: Project) {
  const {defaults, overrides} = project.routeTransitions
  const pages = project.pages.map(({id, parentPageId, shellMode}) => [id, parentPageId ?? '', shellMode])
  const rules = overrides.map(({from, to, preset}) => [from,to,preset])
  const encode = (value: unknown) => JSON.stringify(value).replaceAll('<','\\u003c')
  return [
    '<script lang="ts">',
    "import type {MotionPreset} from './motion'",
    'const pages: [string,string,string][] = ' + encode(pages),
    'const rules: [string,string,MotionPreset][] = ' + encode(rules),
    'export function routeMotion(from: string, to: string) {',
    '  const previous = pages.find(p => p[0] === from)',
    '  const next = pages.find(p => p[0] === to)',
    '  const backward = !!to && previous?.[1] === to',
    '  const override = rules.find(r => r[0] === from && r[1] === to)',
    '  let preset: MotionPreset = ' + encode(defaults.sibling),
    '  if (override) preset = override[2]',
    '  else if (previous && next && previous[2] !== next[2]) preset = ' + encode(defaults.shellSwitch),
    '  else if (backward || (from && next?.[1] === from)) preset = ' + encode(defaults.drillDown),
    "  return {preset, direction: backward ? 'backward' : 'forward'} as const",
    '}',
    "export default {name:'AppShellLayout'}",
    '</script>',
  ]
}
type Navigation = Project['appShell']['navigation']

function navLinks(navigation: Navigation) {
  const groups = new Map<string, string[]>()
  const lines: (string | string[])[] = []
  for (const {route, label, group} of navigation) {
    const link = '      <RouterLink to="' + route + '">' + label.replaceAll('&', '&amp;') + '</RouterLink>'
    if (group === undefined) {
      lines.push(link)
      continue
    }
    let links = groups.get(group)
    if (!links) {
      const name = group.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
        .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      links = []
      groups.set(group, links)
      lines.push('      <div class="ui-nav-group" data-nav-group="' + name + '">',
        '        <span class="ui-nav-group-label">' + name + '</span>', links, '      </div>')
    }
    links.push('  ' + link)
  }
  return lines.flat()
}
export function shellLayout(project: Project) {
  const {navigation, persistentSlots, blueprint} = project.appShell
  const nav = navLinks(navigation)
  const fallback = ['    <nav aria-label="主导航">', ...nav, '    </nav>']
  const slots = persistentSlots.flatMap(id => {
    if (id === 'navigation') return ['    <slot name="navigation">', ...fallback, '    </slot>']
    if (id === 'current-view') return ['    <main><slot name="current-view" /></main>']
    return ['    <slot name="' + id + '" />']
  })
  return [
    ...routeMotion(project),
    '<template>',
    '  <div class="ui-shell" data-shell="' + blueprint + '">',
    ...(persistentSlots.includes('navigation') ? [] : fallback),
    ...slots,
    ...(persistentSlots.includes('current-view') ? [] : ['    <main><slot /></main>']),
    '  </div>', '</template>',
  ].join('\n')
}
const baseCSS = [
  '.ui-shell { min-block-size: 100vh; min-block-size: 100dvh; view-transition-name: ui-shell; }',
  '.ui-page, .ui-row { display:grid; gap:var(--ui-gap); min-inline-size:0; }',
  '.ui-row { grid-template-columns:repeat(12,minmax(0,1fr)); }',
  '.ui-block { min-inline-size:0; grid-column:span var(--phone); overflow-wrap:anywhere; }',
  '@media (min-width:640px) { .ui-block { grid-column:span var(--tablet); } }',
  '@media (min-width:1024px) { .ui-block { grid-column:span var(--desk); } }',
  '@media (max-width:639px) { [data-mobile="bottom-sheet"] dialog {',
  '  margin:auto 0 0; inline-size:100%; max-inline-size:100%; block-size:auto;',
  '  max-block-size:90dvh; padding-block-end:max(1.5rem, env(safe-area-inset-bottom));',
  '  border-radius:1.25rem 1.25rem 0 0; } }',
].join('\n')

const workbenchCSS = [
  '.ui-page[data-layout-mode="workbench"] { box-sizing:border-box; inline-size:100%; max-inline-size:none; }',
  '.ui-shell > main :has([data-layout-mode="workbench"]) { max-inline-size:none; }',
  '@media (min-width:1024px) {',
  '  :where(.ui-shell:has([data-layout-mode="workbench"])) { display:flex; flex-direction:column; }',
  '  .ui-shell:has([data-layout-mode="workbench"]) { block-size:100vh; block-size:100dvh; min-block-size:0; overflow:hidden; }',
  '  .ui-shell:has([data-layout-mode="workbench"]) > main { flex:1; align-self:stretch; min-block-size:0; min-inline-size:0; }',
  '  :where(.ui-shell:has([data-layout-mode="workbench"]) > nav) { max-block-size:40%; overflow-y:auto; }',
  '  .ui-shell > main :has([data-layout-mode="workbench"]) { block-size:100%; min-block-size:0; }',
  '  .ui-page[data-layout-mode="workbench"] { block-size:100%; min-block-size:0; overflow:hidden; }',
  '  .ui-page[data-layout-mode="workbench"], .ui-page[data-layout-mode="workbench"] .ui-region { grid-auto-rows:minmax(0,1fr); }',
  '  .ui-page[data-layout-mode="workbench"] :is(.ui-region,.ui-row,.ui-row--tracks) { align-items:stretch; min-block-size:0; }',
  '  .ui-page[data-layout-mode="workbench"] .ui-block { position:relative; min-block-size:0; overflow-y:auto; overscroll-behavior:contain; }',
  '  .ui-page[data-layout-mode="workbench"] > [data-overlay] { display:contents; }',
  '}',
].join('\n')

export function layoutCSS(pages:Page[], navigation: Navigation = []) {
  const css = [baseCSS]
  if (pages.some(marked)) css.push('.ui-region { display:grid; gap:var(--ui-gap); min-inline-size:0; }')
  if (pages.some(p => Object.values(p.regions).flat().some(row => row.columns))) {
    css.push('@media (min-width:1024px) { .ui-row--tracks { grid-template-columns:var(--ui-cols); } .ui-row--tracks > .ui-block { grid-column:auto; } }')
  }
  if (pages.some(page => page.layoutMode === 'workbench')) css.push(workbenchCSS)
  if (navigation.some(item => item.group !== undefined)) {
    css.push('.ui-nav-group { display:grid; gap:var(--ui-gap); min-inline-size:0; overflow-wrap:anywhere; }',
      '.ui-nav-group-label { font-weight:600; }')
  }
  return css.join('\n')
}
