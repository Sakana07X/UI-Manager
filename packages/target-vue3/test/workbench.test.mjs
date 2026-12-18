import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {build, check, pageLayout, rowSpans, validate} from '../dist/index.js'
import {tokens} from '../dist/assets.js'
import {copy, fixture, read, save, settings} from './compiler.support.mjs'

const desktop = join(fixture,'../../../apps/desktop')

test('document defaults and block metadata keep all legacy output byte-identical', t => {
  const root = copy(t)
  const project = settings(root)
  assert.deepEqual(build(root).changed, [])
  project.pages[0].layoutMode = 'document'
  project.pages[0].regions.main[0].blocks[0].label = '工具栏'
  save(root, project)
  assert.deepEqual(build(root).changed, [])
  assert.doesNotMatch(read(root,'src/ui-gen/layout.css'), /workbench|ui-nav-group/)
  assert.doesNotMatch(read(root,'src/ui-gen/app-shell.layout.vue'), /ui-nav-group/)
})

test('workbench CSS is scoped to the active page and desktop scrolling starts at 1024px', t => {
  const root = copy(t)
  const project = settings(root)
  project.pages[0].layoutMode = 'workbench'
  project.pages[0].regions.main[1].columns = ['240px','1fr','300px']
  save(root, project)
  build(root)
  const css = read(root,'src/ui-gen/layout.css')
  assert.match(read(root,'src/ui-gen/orders-list.layout.vue'), /data-page="orders-list" data-layout-mode="workbench"/)
  assert.doesNotMatch(read(root,'src/ui-gen/order-detail.layout.vue'), /data-layout-mode/)
  const workbench = css.slice(css.indexOf('.ui-page[data-layout-mode="workbench"]'))
  const [fluid, locked] = workbench.split('@media (min-width:1024px)')
  assert.match(fluid, /inline-size:100%; max-inline-size:none/)
  assert.match(fluid, /\.ui-shell > main :has\(.*\) \{ max-inline-size:none;/)
  assert.doesNotMatch(fluid, /overflow|block-size/)
  assert.match(locked, /\.ui-shell:has\(\[data-layout-mode="workbench"\]\).*block-size:100dvh/)
  assert.match(locked, /block-size:100%; min-block-size:0; overflow:hidden/)
  assert.match(locked, /ui-row--tracks.*align-items:stretch/)
  assert.match(locked, /ui-block.*position:relative;.*overflow-y:auto; overscroll-behavior:contain/)
  assert.deepEqual(build(root).changed, [])
  assert.deepEqual(check(root).pending, [])
})

test('project validation and standalone pageLayout reject invalid layout modes', () => {
  const project = settings(fixture)
  const page = project.pages[0]
  for (const mode of ['full', '', 'workbench" hidden', false, null, 0]) {
    page.layoutMode = mode
    assert.throws(() => validate(fixture,project), /layoutMode/)
    assert.throws(() => pageLayout(page), /layoutMode/)
  }
})

test('project schema keeps layout modes and captions optional with bounded text', () => {
  const schema = JSON.parse(readFileSync(new URL('../../../schemas/project.schema.json', import.meta.url)))
  const {page, block} = schema.$defs
  const nav = schema.properties.appShell.properties.navigation.items
  assert.ok(!page.required.includes('layoutMode'))
  assert.deepEqual(page.properties.layoutMode, {type:'string', enum:['document','workbench']})
  for (const [owner, key, limit] of [[nav,'group',64], [block,'label',80]]) {
    assert.ok(!owner.required.includes(key))
    const rule = owner.properties[key]
    assert.deepEqual([rule.type, rule.minLength, rule.maxLength], ['string',1,limit])
    const required = new RegExp(rule.pattern, 'u')
    const forbidden = new RegExp(rule.not.pattern, 'u')
    const accepts = value => typeof value === rule.type && [...value].length >= rule.minLength &&
      [...value].length <= rule.maxLength && required.test(value) && !forbidden.test(value)
    assert.ok(accepts('订单 & "Tools"'))
    assert.ok(accepts('🧭'.repeat(limit)))
    for (const bad of [null, 1, '', '　', '\ufeff', '<', '>', '{', '}', 'a\nb', 'a\u0080', '🧭'.repeat(limit+1)])
      assert.equal(accepts(bad), false, key + ' ' + JSON.stringify(bad))
  }
})

test('captions count Unicode code points and reject control characters or markup', () => {
  const project = settings(fixture)
  const page = project.pages[0]
  const nav = project.appShell.navigation[0]
  const block = page.regions.main[0].blocks[0]
  for (const [item, field, max] of [[nav,'group',64], [block,'label',80]]) {
    for (const value of [null, false, 1, '', '　', '\ufeff', 'a\nb', 'a\u0080', '<', '>', '{', '}', '🧭'.repeat(max+1)]) {
      item[field] = value
      assert.throws(() => validate(fixture,project), new RegExp(field))
    }
    item[field] = '🧭'.repeat(max)
    validate(fixture, project)
  }
})
const body = root => read(root,'src/ui-gen/tokens.css').split('\n').slice(1).join('\n')
const runtime = () => JSON.parse(readFileSync(new URL('../../../registry/core/shared/runtime/engine.json',import.meta.url)))
test('system and built-in output matches the Rust CSS fixtures without palette reads', () => {
  for (const root of [fixture,desktop]) {
    const project = settings(root)
    const css = tokens(project,file => {
      assert.equal(file,'runtime/engine.json')
      return runtime()
    }) + '\n'
    assert.equal(css,body(root))
    assert.equal(css.includes('@media (forced-colors: active)'),root === desktop)
  }
})

test('custom colors and nonzero springs match the Rust CSS fixtures', () => {
  const project = settings(desktop)
  project.palette.preset = 'local'
  const engine = runtime()
  const custom = structuredClone(engine.colors.presets['workbench-slate'])
  const load = path => {
    if (path === 'runtime/engine.json') return engine
    assert.equal(path,'palettes/local.palette.json')
    return custom
  }
  const idle = body(desktop).split('@media (prefers-reduced-motion: reduce)')[0]
    .replace(/(--ui-spring-(?:sm|md|lg): )\d+ms/g,(_,key)=>key+'0ms')
  let active = idle
  for (const [size,ms] of Object.entries({sm:80,md:160,lg:240})) {
    engine.motion.scales[size].durationMs = ms
    active = active.replace('--ui-spring-'+size+': 0ms','--ui-spring-'+size+': '+ms+'ms')
  }
  active += '@media (prefers-reduced-motion: reduce) {\n:root {\n' +
    '  --ui-spring-sm: 0ms;\n  --ui-spring-md: 0ms;\n  --ui-spring-lg: 0ms;\n}\n}\n'
  for (const [level,expected] of [['none',idle],['subtle',active]]) {
    project.motionLevel = level
    const css = tokens(project,load) + '\n'
    assert.match(css,/@media \(forced-colors: active\)/)
    assert.equal(css,expected)
  }
  custom.achromatic = true
  assert.throws(() => tokens(project,load),/neutral/)
  custom.achromatic = false
  custom.modes.dark['text-primary'] = custom.modes.dark['bg-canvas']
  assert.throws(() => tokens(project,load),/contrast/)
  for (const motionLevel of ['unknown','constructor',null])
    assert.throws(() => tokens({...project,motionLevel},load),/motion level/)
})

test('responsive grids pack incomplete rows and reject all unsupported widths', () => {
  for (const [grid,tablet] of [['3+6+3',[6,6,12]],['3+9',[12,12]],['9+3',[12,12]],['4+8',[12,12]]]) {
    assert.deepEqual(rowSpans({grid},1024),grid.split('+').map(Number))
    assert.deepEqual(rowSpans({grid},1023),tablet)
    assert.deepEqual(rowSpans({grid},639),tablet.map(() => 12))
  }
  assert.deepEqual(rowSpans({grid:'4+8',tabletGrid:'3+6+3'},768),[3,9])
  for (const grid of ['1+11','0+12','6+5','2+10','12+','06+6',null]) {
    assert.throws(() => rowSpans({grid},1280))
    assert.throws(() => rowSpans({grid:'12',tabletGrid:grid},1280))
  }
})

test('nine-three grid compiles to nine-three desktop tracks with tablet and phone fallback', () => {
  const project = settings(fixture)
  const page = project.pages[0]
  const row = page.regions.main[1]
  row.grid = '9+3'
  delete row.tabletGrid
  delete row.mobileGrid
  row.blocks = [
    {id: 'orders-count', span: 9, component: 'ui-card'},
    {id: 'revenue', span: 3, component: 'ui-card'},
  ]
  validate(fixture, project)
  assert.deepEqual(rowSpans({grid: row.grid}, 1024), [9, 3])
  assert.deepEqual(rowSpans({grid: row.grid}, 768), [12, 12])
  assert.deepEqual(rowSpans({grid: row.grid}, 375), [12, 12])
  const layout = pageLayout(page)
  assert.ok(layout.includes('data-slot="orders-count" style="--desk:9;--tablet:12;--phone:12"'))
  assert.ok(layout.includes('data-slot="revenue" style="--desk:3;--tablet:12;--phone:12"'))
})

test('fixed and fluid desktop tracks retain responsive spans and region order', t => {
  const root = copy(t)
  const project = settings(root)
  const page = project.pages[0]
  const [header,row,aside] = page.regions.main
  assert.doesNotMatch(pageLayout(page),/ui-region|ui-row--tracks/)
  page.regions = {content:[row]}
  assert.match(pageLayout(page),/<section class="ui-region" data-region="content">/)
  page.regions = {header:[header],main:[row],aside:[aside]}
  row.grid = '3+6+3'
  row.blocks.forEach((b,i) => b.span = [3,6,3][i])
  row.columns = ['240px','2fr','300px']
  assert.ok(pageLayout(page).includes('--ui-cols:240px 2fr 300px'))
  row.columns[1] = '1fr'
  save(root,project)
  build(root)
  const layout = read(root,'src/ui-gen/orders-list.layout.vue')
  assert.deepEqual([...layout.matchAll(/data-region="([^"]+)"/g)].map(m => m[1]),['header','main','aside'])
  assert.deepEqual([...layout.matchAll(/<slot name="([^"]+)"/g)].map(m => m[1]),
    ['toolbar','orders-count','revenue','pending','order-table','create-order'])
  assert.ok(layout.includes('<div class="ui-row ui-row--tracks" style="--ui-cols:240px 1fr 300px">'))
  assert.ok(layout.includes('--desk:3;--tablet:12;--phone:12'))
  const css = read(root,'src/ui-gen/layout.css')
  assert.ok(css.includes('.ui-region { display:grid; gap:var(--ui-gap); min-inline-size:0; }'))
  assert.ok(css.includes('@media (min-width:1024px) { .ui-row--tracks { grid-template-columns:var(--ui-cols); } .ui-row--tracks > .ui-block { grid-column:auto; } }'))
  assert.deepEqual(build(root).changed,[])
  assert.deepEqual(check(root).pending,[])
})

test('column syntax and shared paths are checked before emission', () => {
  const project = settings(fixture)
  const page = project.pages[0]
  const row = page.regions.main[1]
  row.columns = ['12.5rem','minmax(0,1fr)','minmax(12px,24rem)']
  validate(fixture,project)
  for (const sharedStyles of [null,['src/../a.css'],['src/ui-gen/a.css'],['src/a.css','src/a.css']])
    assert.throws(() => validate(fixture,{...project,sharedStyles}),/sharedStyles/)
  for (const columns of [[],null,'1fr',['2fr'],...[1,'fr','minmax(0,fr)','0fr','url(x)','1fr;','1fr\n','1fr{}','minmax(0,2fr)','1fr"'].map(v => [v,'2fr','3fr'])]) {
    row.columns = columns
    assert.throws(() => validate(fixture,project),/columns/)
    assert.throws(() => pageLayout(page),/columns/)
  }
})

test('regions require a nonempty record of named, nonempty row arrays', () => {
  const project = settings(fixture)
  const page = project.pages[0]
  const {main} = page.regions
  const longest = 'a'.repeat(120)
  page.regions = {[longest]:main}
  validate(fixture,project)
  assert.ok(pageLayout(page).includes('data-region="' + longest + '"'))
  for (const regions of [null,[],{},'main',{main:[]},{main,side:[]},{main:null},{main:{}},
    {Main:main},{'side_bar':main},{[longest+'a']:main},Object.assign(new Date(),{main})]) {
    page.regions = regions
    assert.throws(() => validate(fixture,project),/region|identifier/i)
    assert.throws(() => pageLayout(page),/region|identifier/i)
  }
})
