import { createHash } from 'node:crypto'
import {proofs} from '../../tools/quality/payload.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { validateProject, validateAssets, validateSources } from '../../schemas/validate.mjs'

const root = new URL('../../', import.meta.url)
const file = name => new URL(name, root)
const load = name => JSON.parse(readFileSync(file(name), 'utf8').replace(/^\uFEFF/, ''))
const project = () => load('schemas/fixtures/project.valid.json')
const catalog = () => load('sources.yaml')
const internal = process.env.UI_MANAGER_PUBLIC_CHECK !== '1' && (existsSync(file('sources.yaml')) || existsSync(file('sync-lock.json')))
const synced = internal ? load('sync-lock.json') : null
const rejected = (code, fn) => assert.throws(fn, err => err.code === code)

test('four Draft 2020-12 schemas plus passing and failing fixtures', t => {
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3')
  const cmd = python === 'py' ? ['-3'] : []
  const result = spawnSync(python, [...cmd, '-B', fileURLToPath(new URL('contracts.schema.py', import.meta.url))],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, PYTHONUTF8: '1' } })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr || result.stdout)
  t.diagnostic(result.stdout.trim())
})

test('source identity/order, restrictions and minimum verified provenance', {skip:internal?false:'Maintainer catalog not part of public checks'}, () => {
  const c = catalog()
  validateSources(c, synced)
  assert.deepEqual(c.sources.map(s => s.number), Array.from({length: 35}, (_,i) => i+1))
  assert.equal(c.sources.filter(s => s.adapter === 'none').length, 13)
  assert.deepEqual(c.sources.slice(30,34).map(s => s.package),
    ['@iconify-json/lucide','@iconify-json/tabler','@iconify-json/ph','@iconify-json/heroicons'])
  const count = level => c.sources.filter(s => s.level === level).length
  assert.deepEqual(['L1','L2','L1/L2','L3','L4'].map(count), [13,6,3,3,10])
  function fail(index, patch, code) {
    const copy = catalog()
    Object.assign(copy.sources[index], patch)
    rejected(code, () => validateSources(copy, synced))
  }
  fail(0, {number:2}, 'DUPLICATE_SOURCE_NUMBER')
  fail(2, {id:c.sources[5].id}, 'DUPLICATE_SOURCE_ID')
  fail(18, {fetch:true}, 'RESTRICTED_SOURCE')
  fail(34, {adapter:'npm-pkg'}, 'RESTRICTED_SOURCE')
  fail(17, {allowPaths:['skills/scrolltide-ai-studio/library/private.txt']}, 'RESTRICTED_PATH')
  fail(17, {excludePaths:[]}, 'MISSING_EXCLUSION')
  fail(1, {fetch:true}, 'UNVERIFIED_SOURCE')
  fail(0, {subsets:[]}, 'MIXED_POLICY')
  rejected('UNAPPROVED_LOCK', () => validateSources(c,
    {schemaVersion:1,entries:[...synced.entries,{sourceId:'remix-icon',path:'icon.svg'}]}))
})

test('orders example, spans, view paths, graph and route/overlay references', () => {
  validateProject(project())
  const example = 'packages/target-vue3/example/.ui-manager.json'
  if (existsSync(file(example))) validateProject(load(example))
  for (const [code, change] of [
    ['DUPLICATE_PAGE', (a,b) => { b.id = a.id }],
    ['DUPLICATE_ROUTE', (a,b) => { b.route = a.route }],
    ['INVALID_VIEW_PATH', a => { a.view = 'src/../outside' }],
    ['ORPHAN_PARENT', a => { a.parentPageId = 'unknown' }],
    ['PARENT_CYCLE', (a,b) => { a.parentPageId = b.id }],
    ['BAD_GRID', a => { a.regions.main[1].grid = '4+5+4' }],
    ['SPAN_MISMATCH', a => { a.regions.main[0].blocks[0].span = 3 }],
    ['DUPLICATE_BLOCK', a => { a.regions.main[1].blocks[0].id = 'toolbar' }],
    ['ORPHAN_OVERLAY', a => { a.overlays = [] }],
    ['ORPHAN_ROUTE', a => { a.regions.main[0].blocks[0].interactions[0].target = 'route:missing' }]
  ]) {
    const p = project()
    change(...p.pages)
    rejected(code, () => validateProject(p))
  }
})

test('asset dependencies are scoped to their pack; conflicting IDs fail', () => {
  const a = load('schemas/fixtures/asset.valid.json')
  validateAssets([a])
  rejected('DUPLICATE_ASSET_ID', () => validateAssets([a, a]))
  rejected('INVALID_ASSET_REFERENCE', () => validateAssets([{...a, dependencies:['missing']}]))
  rejected('MISSING_ATTRIBUTION', () => validateAssets([{...a, provenance:[]}]))
  const base = 'registry/core/shared/'
  if (existsSync(file(base))) {
    const assets = readdirSync(file(base), {recursive:true}).map(n => n.replaceAll('\\','/'))
      .filter(n => n.endsWith('.json') && n !== 'runtime/engine.json').map(n => load(base + n))
    const engine = load(base + 'runtime/engine.json')
    assert.equal(engine.schemaVersion,1)
    assert.equal(engine.colors.slots.length,22)
    rejected('ASSET_SCHEMA', () => validateAssets([engine]))
    validateAssets(assets)
  }
})

test('indexed npm evidence is bound to the exact data and local license bytes', () => {
  assert.equal(proofs().length, 4)
  if (!synced) return
  for (const pin of load('registry/public-icons.lock.json').entries) {
    const row = synced.entries.find(e=>e.sourceId===pin.sourceId)
    for (const [key,value] of Object.entries(pin)) assert.equal(row[key],value,pin.sourceId+' '+key)
  }
  for (const entry of synced.entries) {
    if (entry.status !== 'verified' || !entry.package?.startsWith('@iconify-json/')) continue
    const prefix = entry.package.slice('@iconify-json/'.length)
    assert.match(prefix, /^[a-z-]+$/)
    const filename = 'registry/core/shared/icons/' + prefix + '.index.json'
    const index = load(filename)
    assert.equal(createHash('sha256').update(readFileSync(file(filename))).digest('hex'), entry.indexSha256)
    const s = index.source
    assert.equal(s.sourceId, entry.sourceId)
    assert.equal(s.upstreamRef, entry.upstreamRef)
    assert.equal(s.integrity, entry.integrity)
    assert.equal(s.licenseRef, entry.licenseRef)
    assert.equal(s.tarballUrl, entry.tarballUrl)
    assert.equal(s.iconsSha256, entry.sha256)
    assert.equal(s.tarballSha256, entry.tarballSha256)
    assert.equal(entry.licensePath, 'registry/core/shared/icons/licenses/' + prefix + '.txt')
    assert.equal(s.licenseSha256, entry.licenseSha256)
    assert.equal(s.licenseIntegrity, entry.licenseIntegrity)
    assert.equal(s.licenseUrl, entry.licenseUrl)
    assert.equal(createHash('sha256').update(readFileSync(file(entry.licensePath))).digest('hex'), entry.licenseSha256)
    const evidence = index.provenance.find(p => p.sourceId === entry.sourceId)
    assert.ok(evidence)
    assert.equal(evidence.license, entry.license)
    assert.equal(evidence.author, entry.author)
  }
})

test('project schema restricts shared entries and desktop tracks', () => {
  const schema = load('schemas/project.schema.json')
  const shared = schema.properties.sharedStyles
  assert.equal(shared.uniqueItems,true)
  const path = new RegExp(shared.items.pattern)
  for (const valid of ['src/shell/chrome.css','src/nested/header.scss','src/a.less']) assert.match(valid,path)
  for (const bad of ['../a.css','src/../a.css','src/ui-gen/a.css','src/UI-GEN/a.css','src/a.css\n',
    '/src/a.css','src\\a.css','src//a.css','src/./a.css','src/a.ts','C:/a.css']) assert.doesNotMatch(bad,path)
  const {columns,grid} = schema.$defs.row.properties
  assert.deepEqual([columns.minItems,columns.maxItems],[1,4])
  const track = new RegExp(columns.items.pattern)
  for (const value of ['240px','1fr','2fr','300px','20.5rem','minmax(0,1fr)','minmax(8px,12rem)']) assert.match(value,track)
  for (const value of ['fr','minmax(0,fr)','1fr;','url(x)','1fr\n','0fr','-1px','1fr{}','minmax(0,2fr)']) assert.doesNotMatch(value,track)
  assert.deepEqual(grid.enum,['12','6+6','8+4','4+8','3+9','9+3','4+4+4','3+6+3'])
})
