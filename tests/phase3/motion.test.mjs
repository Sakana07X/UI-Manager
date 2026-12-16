import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdirSync, mkdtempDisposableSync, readFileSync,
  realpathSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { tokens } from '../../packages/target-vue3/dist/assets.js'
import { digest, stamped } from '../../packages/target-vue3/dist/files.js'
import { tree } from '../../tools/packager/release.mjs'
import { validateAssets } from '../../schemas/validate.mjs'

const root = resolve(import.meta.dirname, '../..')
const target = join(root, 'target')
const cli = join(target, 'debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const retired = ['filter-expand','toast-rise','detail-forward','result-stagger','dock-hint','settled-count']
const categories = {
  feedback:'UiPresence',overlay:'UiPresence',list:'UiStaggerList',
  collapse:'UiCollapse',switch:'UiSwitch',loading:'UiPresence',
}

// Synthetic protocol probes, never loaded from or written to the public registry.
function probe(category, scale, pack='private-test') {
  const id = 'probe-' + category + '-' + scale
  const trigger = {zh:'测试 '+id, en:'Test '+id}
  const durationMs = {sm:140, md:180, lg:240}[scale]
  const state = '0→1'
  const subtle = {durationMs,leaveMs:Math.round(durationMs*.7),transform:'none',staggerMs:0}
  return {
    schemaVersion:1, version:'1.0.0', id, kind:'motion', pack, private:true,
    title:trigger, trigger, tags:['probe'], category, scale, states:state,
    targets:['vue3'], dependencies:[], fallback:'none', reduced:'none',
    provenance:[{sourceId:'original', author:'Test fixture', license:null, sourceUrl:null, upstreamRef:null, modifications:[]}],
    summary:{zh:trigger.zh+' '+state+' '+durationMs+'ms',en:trigger.en+' '+state+' '+durationMs+'ms'},
    levels:{
      none:{durationMs:0,leaveMs:0,transform:'none',staggerMs:0},
      subtle, expressive:{...subtle,staggerMs:category==='list'?40:0,maxStaggerMs:300},
    },
    primitive:categories[category], properties:['opacity'], forbidden:['transition-all'],
    interrupt:category==='list'?'retain-keys':category==='collapse'?'reverse':'replace',
  }
}
const recipes = Object.keys(categories).flatMap(category => ['sm','md','lg'].map(scale=>probe(category,scale)))

function checkRecipe(recipe) {
  const { category, primitive, scale, levels, properties } = recipe
  assert.equal(recipe.kind, 'motion')
  assert.ok(['UiSwitch','UiPresence','UiCollapse','UiStaggerList'].includes(primitive))
  assert.equal(recipe.reduced, 'none')
  assert.deepEqual(levels.none, {durationMs:0, leaveMs:0, transform:'none', staggerMs:0})
  assert.equal(levels.subtle.durationMs, {sm:140, md:180, lg:240}[scale])
  assert.equal(levels.subtle.leaveMs, Math.round(levels.subtle.durationMs * .7))
  assert.equal(levels.subtle.staggerMs, 0)
  assert.ok(levels.expressive.durationMs <= 450)
  assert.ok(levels.expressive.maxStaggerMs <= 300)
  if (category === 'list') assert.ok(levels.expressive.staggerMs >= 30 && levels.expressive.staggerMs <= 50)
  else assert.equal(levels.expressive.staggerMs, 0)
  for (const language of ['zh', 'en']) {
    assert.ok(recipe.summary[language].includes(recipe.trigger[language]))
    assert.ok(recipe.summary[language].includes(recipe.states))
    assert.ok(recipe.summary[language].includes(levels.subtle.durationMs + 'ms'))
  }
  assert.ok(['replace', 'reverse', 'retain-keys'].includes(recipe.interrupt))
  assert.ok(recipe.forbidden.includes('transition-all'))
  assert.ok(properties.every(name => ['opacity', 'transform'].includes(name) ||
    (primitive === 'UiCollapse' && name === 'grid-template-rows')))
}

test('release inventory contains neutral runtime and attributed motion guidance, not runnable presets', () => {
  const inputs = new Map(tree())
  for (const path of inputs.keys())
    assert.doesNotMatch(path, /(^|\/)(packs|motions|transitions|pack-calm-motion)\/|\.(motion|transition)\.json$/)
  const runtime = JSON.parse(inputs.get('registry/core/shared/runtime/engine.json'))
  assert.deepEqual(runtime.motion.levels, {none:{},subtle:{},expressive:{}})
  assert.equal(runtime.version, '0.4.0')
  assert.deepEqual(Object.values(runtime.motion.scales).map(s=>s.durationMs), [140,180,240])
  const catalog = JSON.parse(inputs.get('packages/design-knowledge/extended.json'))
  const references = catalog.entries.filter(row=>row.kind==='motion')
  assert.ok(references.some(row=>row.timing))
  assert.ok(references.some(row=>row.id==='mwg-motion'))
  for (const row of references) {
    const source = catalog.sources.find(s=>s.id===row.sourceId)
    assert.ok(source?.author && source.license && row.url.startsWith(source.url+'/blob/'+source.ref+'/'))
    for (const language of ['en','zh']) assert.ok(row.recommendation[language] && row.counterexample[language])
    assert.ok(!('primitive' in row) && !('levels' in row) && !retired.includes(row.id))
  }
})

test('private test matrix covers six categories, three scales, bilingual timing and static fallbacks', () => {
  validateAssets(recipes)
  assert.equal(recipes.length, 18)
  assert.equal(new Set(recipes.map(r => r.trigger.en)).size, recipes.length)
  assert.deepEqual(new Set(recipes.map(r=>r.primitive)),new Set(['UiSwitch','UiPresence','UiCollapse','UiStaggerList']))
  for (const recipe of recipes) checkRecipe(recipe)
  const invalid = structuredClone(recipes[0])
  invalid.levels.expressive.durationMs = 451
  assert.throws(()=>checkRecipe(invalid),assert.AssertionError)
  assert.throws(()=>validateAssets([{...recipes[0],provenance:[]}]),/MISSING_ATTRIBUTION/)
})

function sandbox(t, html=false) {
  // The CLI may not be built yet when this file runs on its own, so the directory can be absent.
  mkdirSync(target, {recursive:true})
  const temp = mkdtempDisposableSync(join(target, 'motion-test-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(temp.path)), realpathSync(target))
    assert.ok(basename(temp.path).startsWith('motion-test-'))
    temp.remove()
  })
  const workspace = join(temp.path,'app')
  const home = join(temp.path,'state')
  mkdirSync(workspace)
  const brief = json(join(root,'packages/target-vue3/example/.ui-manager.json'))
  const save = () => writeFileSync(join(workspace,'.ui-manager.json'),JSON.stringify(brief))
  function execute(...args) {
    const result = spawnSync(cli, [...args,'--workspace-dir', workspace, '--json'],
      {encoding:'utf8',timeout:15000,windowsHide:true,env:{...process.env,UI_MANAGER_HOME:home}})
    if (result.error) throw result.error
    return result
  }
  function read(id,lang='en') {
    const result=execute('motion','get',id,'--lang',lang)
    assert.equal(result.status,0,result.stderr)
    return JSON.parse(result.stdout)
  }
  function missing(id) {
    const result=execute('motion','get',id)
    assert.notEqual(result.status,0)
    assert.match(result.stderr,/Motion not found/)
  }
  if (html) {
    const result=execute('new','--target','html')
    assert.equal(result.status,0,result.stderr)
  } else save()
  return {workspace,home,brief,save,execute,read,missing}
}

test('Rust HTML and Vue compile identical spring, extra and forced color bytes', t => {
  const {workspace,execute}=sandbox(t,true)
  const runtime=json(join(root,'registry/core/shared/runtime/engine.json'))
  const project=join(workspace,'.ui-manager.json')
  const brief=json(project)
  const overrides=join(workspace,'.ui-manager/overrides/palettes')
  mkdirSync(overrides,{recursive:true})
  const palette={schemaVersion:1,id:'sample',kind:'palette',pack:'local',version:'0.4.0',
    modes:runtime.colors.presets['workbench-slate'].modes,
    extras:{light:{'chart-1':'#abcdef',accent:'#FE1234'},dark:{accent:'#012345','chart-1':'#FEDCBA'}}}
  writeFileSync(join(overrides,'sample.palette.json'),JSON.stringify(palette))
  const lock=join(workspace,'.ui-manager/lock.json')
  const inputs=json(lock)
  inputs.assets.push({path:'palette/sample',version:palette.version,sha256:digest(JSON.stringify(palette))})
  writeFileSync(lock,JSON.stringify(inputs))
  brief.palette.preset='sample'
  for (const level of ['none','subtle','expressive']) {
    brief.motionLevel=level
    writeFileSync(project,JSON.stringify(brief))
    const result=execute('build')
    assert.equal(result.status,0,result.stderr)
    const css=tokens(brief,path=>path==='runtime/engine.json'?runtime:palette)
    assert.equal(readFileSync(join(workspace,'src/ui-gen/tokens.css'),'utf8'),stamped('tokens.css',css))
  }
})

test('motion get resolves only local inputs at the requested language and level', t => {
  const {workspace,brief,save,execute,read,missing}=sandbox(t)
  for (const id of retired) missing(id)
  const dir=join(workspace,'.ui-manager','overrides','motions')
  mkdirSync(dir,{recursive:true})
  const write=row=>writeFileSync(join(dir,row.id+'.motion.json'),JSON.stringify(row))
  recipes.forEach(write)
  brief.motionLevel='subtle'
  save()
  for (const row of recipes) {
    for (const lang of ['zh','en']) {
      const actual=read(row.id,lang)
      assert.equal(actual.instruction,row.summary[lang])
      assert.equal(actual.primitive,row.primitive)
      assert.deepEqual(actual.settings,row.levels.subtle)
    }
  }
  const list=recipes.find(row=>row.category==='list'&&row.scale==='md')
  brief.motionLevel='expressive'
  save()
  assert.deepEqual(read(list.id).settings,list.levels.expressive)
  brief.motionLevel='none'
  save()
  for (const lang of ['zh','en']) {
    const still=read(list.id,lang)
    assert.deepEqual(still.settings,list.levels.none)
    assert.ok(still.instruction.startsWith(list.trigger[lang]))
    assert.match(still.instruction,/\b0ms/)
    assert.doesNotMatch(still.instruction,/180ms|6px/)
  }
  write({...list,levels:{}})
  const response=execute('motion','get',list.id)
  assert.notEqual(response.status,0)
  assert.match(response.stderr,/Incomplete motion recipe/)
})

function writeRelease(dir, entries, id) {
  let bytes=0
  for(const row of entries){
    const data=JSON.stringify(row)
    const size=Buffer.byteLength(data)
    bytes+=size
    assert.ok(size<=30_000)
    assert.deepEqual(row.dependencies,[])
    assert.equal(row.pack,id)
    assert.equal(row.provenance[0].author,'Test fixture')
    assert.doesNotMatch(data,/<script|https?:|javascript:|data:|url\(|"exec"|"code"/i)
    const file=row.kind==='pack'?'pack.json':'motions/'+row.id+'.motion.json'
    assert.match(file,/^(pack\.json|motions\/[a-z-]+\.motion\.json)$/)
    const path=join(dir,id,file)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,data,{flag:'wx'})
  }
  return bytes
}

function assertContextNeutral(execute, brief, query, hidden) {
  const result=execute('context','--page',brief.pages[0].id,'--query',query)
  assert.equal(result.status,0,result.stderr)
  const {items}=JSON.parse(result.stdout)
  assert.ok(Array.isArray(items)&&items.every(item=>item.id!==query && !hidden.includes(item.source)))
}

test('isolated data-only pack requires explicit opt-in; retired releases stay unavailable', t => {
  const {home,brief,save,execute,read,missing}=sandbox(t)
  const id='fixture-motion'
  const additions=[probe('feedback','sm',id),probe('loading','md',id)]
  const {schemaVersion,version,targets,dependencies,provenance,fallback}=additions[0]
  const label={zh:'测试包',en:'Test pack'}
  const manifest={schemaVersion,version,targets,dependencies,provenance,fallback,
    id,pack:id,kind:'pack',title:label,summary:label,tags:['probe'],assets:additions.map(a=>a.id),enabledByDefault:false}
  const entries=[manifest,...additions]
  validateAssets(entries)
  assert.equal(manifest.enabledByDefault,false)
  const dir=join(home,'releases','fixture','packs')
  assert.ok(writeRelease(dir,entries,id)<1_500_000)
  // Same test-only envelope in a stale release must not re-enable the withdrawn namespace.
  const old='pack-calm-motion'
  const blocked=probe('switch','lg',old)
  mkdirSync(join(dir,old))
  writeFileSync(join(dir,old,'probe.motion.json'),JSON.stringify(blocked))
  writeFileSync(join(home,'current.json'),JSON.stringify({current:'fixture'}))
  for(const row of additions)missing(row.id)
  brief.enabledPacks=['core',id,old]
  save()
  for(const row of additions){
    checkRecipe(row)
    assert.deepEqual(read(row.id).settings,row.levels.none)
  }
  missing(blocked.id)
  for(const query of [...retired,blocked.id,additions[0].id]) assertContextNeutral(execute,brief,query,[old,id])
  brief.enabledPacks=['core']
  save()
  for(const row of additions)missing(row.id)
})
