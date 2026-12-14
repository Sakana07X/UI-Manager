import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname, join, resolve} from 'node:path'
import {scan} from '../dist/scan.js'
import {createHash} from 'node:crypto'
import {build, check, inspect, lock, repair, rowSpans, validate} from '../dist/index.js'
import {validateProject} from '../../../schemas/validate.mjs'

const here = fileURLToPath(new URL('../',import.meta.url))
const fixture = join(here,'example')
const read = (root,path) => readFileSync(join(root,path),'utf8')
const settings = root => JSON.parse(read(root,'.ui-manager.json'))
const write = (root,path,text) => writeFileSync(join(root,path), text)
const save = (root,value) => write(root,'.ui-manager.json', JSON.stringify(value,null,2))
const sum = text => createHash('sha256').update(text).digest('hex')
const layout = 'src/ui-gen/orders-list.layout.vue'
const lockFile = '.ui-manager/lock.json'

function copy(t) {
  const folder = mkdtempSync(join(here,'.test-'))
  t.after(() => {
    if (resolve(folder).startsWith(join(here,'.test-'))) rmSync(folder,{recursive:true,force:true})
  })
  for (const name of ['src','.ui-manager']) cpSync(join(fixture,name),join(folder,name),{recursive:true})
  copyFileSync(join(fixture,'.ui-manager.json'),join(folder,'.ui-manager.json'))
  return folder
}
function state(project) {
  return Object.fromEntries(readdirSync(join(project,'src/ui-gen')).map(name => {
    const file = join(project,'src/ui-gen',name)
    return [name, [sum(readFileSync(file)),statSync(file,{bigint:true}).mtimeNs]]
  }))
}
test('dual-page project matches shared contract, generated SHA-256, no drift', () => {
  assert.equal(validateProject(settings(fixture)).target, 'vue3')
  const result = check(fixture)
  assert.deepEqual(result.pending,[])
  assert.deepEqual(result.findings,[])
  assert.deepEqual(result.props['src/components/UiIcon.vue'],['name'])
  const manifest = JSON.parse(read(fixture,'.ui-manager/generated.json'))
  assert.equal(Object.keys(manifest).length,9)
  for (const [name, hash] of Object.entries(manifest)) {
    const output = read(fixture,'src/ui-gen/' + name)
    const [header, ...body] = output.split('\n')
    assert.ok(header.includes('sha256:' + sum(body.join('\n'))), name)
    assert.equal(hash,sum(output))
    assert.ok(!output.includes('\r'))
  }
})
test('reorder rewrites one layout only; business and lock untouched; no-op preserves mtimes', t => {
  const root = copy(t)
  const project = settings(root)
  const files = [...project.pages.map(p => p.view),lockFile,'src/main.ts','src/App.vue']
  const baseline = files.map(f => sum(read(root,f)))
  const before = state(root)
  assert.deepEqual(build(root).changed,[])
  assert.deepEqual(state(root),before)
  const rows = project.pages[0].regions.main
  ;[rows[0],rows[1]] = [rows[1],rows[0]]
  save(root,project)
  assert.deepEqual(build(root).changed,[layout])
  const html = read(root,layout)
  assert.ok(html.indexOf('name="toolbar"') > html.indexOf('name="orders-count"'))
  assert.deepEqual(files.map(f => sum(read(root,f))), baseline)
  assert.deepEqual(check(root).pending,[])
  const reordered = state(root)
  assert.deepEqual(build(root).changed,[])
  assert.deepEqual(state(root),reordered)
})
test('rejects missing slots, unknown page targets, duplicate names, mismatched spans, cycles and paths', t => {
  const root = copy(t)
  const current = state(root)
  for (const mutate of [
    p => p.pages[0].regions.main[0].blocks[0].id = 'new-toolbar',
    p => p.pages[0].regions.main[0].blocks[0].interactions[0].target = 'overlay:not-found',
    p => p.pages[1].id = 'orders-list',
    p => p.pages[1].regions.main[0].blocks[0].span = 12,
    p => p.pages[0].parentPageId = 'order-detail',
    p => p.pages[0].view = '../orders.vue',
  ]) {
    const project = settings(root)
    mutate(project)
    save(root,project)
    assert.throws(() => build(root))
    assert.deepEqual(state(root),current)
  }
  assert.throws(() => validate(root,{...settings(root),schemaVersion:2}))
})
test('manually changed files get unique backups; unmanaged collisions never overwrite', t => {
  const root = copy(t)
  const original = read(root,layout)
  write(root,layout,'edited by hand')
  assert.throws(() => build(root),/Modified/)
  assert.throws(() => build(root),/Modified/)
  const backups = readdirSync(join(root,'src/ui-gen')).filter(name => name.endsWith('.bak'))
  assert.equal(backups.length,2)
  for (const name of backups) assert.equal(read(root,'src/ui-gen/' + name),'edited by hand')
  assert.equal(read(root,layout),'edited by hand')
  build(root,{restore:['orders-list.layout.vue']})
  assert.equal(read(root,layout),original)
  write(root,'.ui-manager/generated.json','{}')
  assert.throws(() => build(root),/Unmanaged/)
  assert.equal(read(root,layout),original)
})
test('retired lock references block compiler writes without touching existing data', t => {
  const root = copy(t)
  const old = JSON.parse(read(root,lockFile))
  const path = 'transitions/slide-x.transition.json'
  old.assets.push({path, version:'0.1.0', sha256:'0'.repeat(64)})
  const privatePath = '.ui-manager/overrides/' + path
  mkdirSync(join(root,'.ui-manager/overrides/transitions'),{recursive:true})
  write(root,privatePath,'{"id":"slide-x"}')
  write(root,lockFile,JSON.stringify(old))
  const file = 'src/components/Sample.vue'
  write(root,file,'<template><div class="flex"><div class="truncate">A</div></div></template>')
  const records = [file,privatePath,lockFile,'.ui-manager.json','.ui-manager/generated.json']
  const before = state(root)
  const bytes = records.map(f=>read(root,f))
  for (const operation of [build,lock,check,()=>repair(root,file,true)]) {
    assert.throws(()=>operation(root),/Unavailable project asset: transitions\/slide-x\.transition\.json/)
  }
  assert.deepEqual(state(root),before)
  assert.deepEqual(records.map(f=>read(root,f)),bytes)
  old.assets.at(-1).path='overrides/'+path
  write(root,lockFile,JSON.stringify(old))
  assert.throws(()=>build(root),/lock mismatch/)
})
test('current lock is mandatory; mutation and concurrent builds fail closed', t => {
  const root = copy(t)
  const original = read(root,lockFile)
  write(root,lockFile,'{}')
  assert.throws(() => build(root),/lock mismatch/)
  assert.throws(() => lock(root),/differs/)
  write(root,lockFile,original)
  write(root,'.ui-manager/build.lock',String(process.pid))
  assert.throws(() => build(root),/Concurrent/)
  assert.equal(read(root,'.ui-manager/build.lock'),String(process.pid))
})
test('missing views may be pending during setup, never acceptable on delivery', t => {
  const root = copy(t)
  const p = settings(root)
  p.pages[0].view = 'src/views/Unbound.vue'
  save(root,p)
  assert.deepEqual(build(root).pending,['src/views/Unbound.vue'])
  assert.throws(() => check(root),/Missing view/)
})
test('mobile, tablet and desktop boundaries keep input order', () => {
  const row = {grid:'4+4+4'}
  for (const w of [375,639]) assert.deepEqual(rowSpans(row,w), [12,12,12])
  for (const w of [640,768,1023]) assert.deepEqual(rowSpans(row,w), [6,6,12])
  for (const w of [1024,1280]) assert.deepEqual(rowSpans(row,w), [4,4,4])
  assert.deepEqual(rowSpans({grid:'8+4'},768),[12,12])
})
test('Vue warnings are located and unambiguous fixes alone are idempotent', t => {
  const root = copy(t)
  const file = 'src/components/Sample.vue'
  const sample = '<template>\n<div class="flex"><div class="truncate">A</div>' +
    '<a @mouseenter="alert(1)" class="transition-all">B</a>' +
    '<div v-for="(entry,index) in entries" :key="index">{{entry}}</div></div></template>'
  write(root,file,sample)
  const preview = repair(root,file)
  assert.equal(preview.diff.length,1)
  assert.deepEqual(new Set(preview.findings.map(f=>f.rule)),new Set(['VUE001','VUE002','VUE003']))
  assert.ok(preview.findings.every(f=>f.line === 2 && f.column > 0))
  assert.equal(read(root,file),sample)
  repair(root,file,true)
  assert.equal(read(root,file),sample.replace('class="truncate"','class="truncate min-w-0"'))
  assert.deepEqual(repair(root,file,true).diff,[])
  assert.throws(() => inspect('<template><section></template>','invalid.vue'))
  assert.throws(() => repair(root,layout,true),/Not a business/)
})
test('custom symbol, duplicate names, malformed SVG and unknown icon diagnostics', t => {
  const root = copy(t)
  const path = '.ui-manager/overrides/icons'
  mkdirSync(join(root,path),{recursive:true})
  const icon = path + '/search.svg'
  const component = 'src/components/Secondary.vue'
  write(root,component,'<template><UiIcon name="custom:search"/><UiIcon name="lucide:search"/></template>')
  write(root,icon,'<svg viewBox="0 0 24 24"><path fill="currentColor" d="M1 1h12v12H1Z"/></svg>')
  rmSync(join(root,lockFile))
  lock(root)
  build(root)
  const sprite = read(root,'src/ui-gen/icons-sprite.svg')
  assert.equal(sprite.match(/id="lucide:search"/g).length,1)
  assert.equal(sprite.match(/id="custom:search"/g).length,1)
  assert.ok(sprite.includes('fill="currentColor"'))
  write(root,icon,'<svg><script>alert(1)</script></svg>')
  assert.throws(() => build(root),/SVG/)
  assert.equal(read(root,'src/ui-gen/icons-sprite.svg'),sprite)
  write(root,component,'<template><UiIcon name="lucide:missing-symbol"/></template>')
  assert.throws(() => build(root),/Missing offline icon/)
  assert.ok(existsSync(join(root,layout)))
})

function adopted(t,view,manifest) {
  const root=mkdtempSync(join(here,'.test-adopt-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const project=settings(fixture)
  project.appShell.navigation=[]
  project.routeTransitions.overrides=[]
  project.pages=[{id:'home',title:'Home',route:'/',view,bindingPending:true,shellMode:'default',
    regions:{main:[{grid:'12',blocks:[{id:'content',span:12}]}]},overlays:[]}]
  save(root,project)
  write(root,'package.json',JSON.stringify(manifest))
  mkdirSync(dirname(join(root,view)),{recursive:true})
  write(root,view,'<template><AppLayout><template #content>Original</template></AppLayout></template>')
  return {root,project}
}

test('only declared Vue 3 and Nuxt 3/4 entry files are inputs; imports and slots must match',t=>{
  const cases=[
    ['App.vue',{dependencies:{vue:'^3.5.0'}}],
    ['app.vue',{devDependencies:{vue:'~3.4'}}],
    ['app/App.vue',{dependencies:{vue:'3.x'}}],
    ['app/app.vue',{devDependencies:{nuxt:'4'}}],
    ['pages/index.vue',{dependencies:{nuxt:'^3.12.0'}}],
    ['app/pages/index.vue',{dependencies:{nuxt:'^4.2.0'}}],
    ['app/pages/one/two/three/four/list-view.vue',{devDependencies:{nuxt:'4.1.0'}}],
  ]
  for(const [view,manifest] of cases) {
    const {root,project}=adopted(t,view,manifest)
    if(view==='app/pages/index.vue') {
      write(root,'app/app.vue','<template><NuxtPage /></template>')
      write(root,'app/pages/not-selected.vue','<template><invalid></template>')
      write(root,'nuxt.config.ts','throw new Error("Project configuration must not run")')
    }
    const before=read(root,view)
    validateProject(project)
    assert.equal(existsSync(join(root,'src')),false)
    lock(root)
    const first=build(root)
    assert.deepEqual(first.pending,[view])
    assert.deepEqual(Object.keys(first.props),[view])
    assert.equal(read(root,view),before)
    assert.throws(()=>check(root),/pending slot/)
    assert.throws(()=>repair(root,view,true),/Not a business/)
    assert.equal(read(root,view),before)
    const path='../'.repeat(view.split('/').length-1)||'./'
    const bound='<script setup>import AppLayout from "'+path+'src/ui-gen/home.layout.vue"</script>\n'+before
    write(root,view,bound)
    assert.deepEqual(build(root).pending,[])
    assert.deepEqual(check(root).pending,[])
    const hashes=scan(root,project,true).hashes
    assert.equal(hashes.get(join(root,view)),sum(bound))
    assert.equal(hashes.get(join(root,'package.json')),sum(JSON.stringify(manifest)))
    const fixed=state(root)
    delete project.pages[0].bindingPending
    save(root,project)
    for(const invalid of [bound.replace('home.layout','other.layout'),bound.replace('#content','#missing'),before]) {
      write(root,view,invalid)
      assert.throws(()=>check(root),/pending slot/)
      assert.equal(read(root,view),invalid)
    }
    write(root,view,bound)
    write(root,'package.json',JSON.stringify({dependencies:{vue:'^2.7.0'}}))
    assert.throws(()=>build(root),/Unsupported Vue/)
    assert.deepEqual(state(root),fixed)
  }
})

test('Nuxt root aliases only bind the exact declared generated layout and named template',t=>{
  for(const manifest of [{dependencies:{nuxt:'^4.6.4'}},{devDependencies:{nuxt:'3'}},{dependencies:{vue:'3'}}]) {
    const view='app/pages/index.vue'
    const {root}=adopted(t,view,manifest)
    const source='<script setup>import AppLayout from "~~/src/ui-gen/home.layout.vue"</script>\n'+read(root,view)
    write(root,view,source)
    lock(root)
    if(manifest.dependencies?.vue) {
      assert.deepEqual(build(root).pending,[view])
      assert.throws(()=>check(root),/pending slot/)
      continue
    }
    assert.deepEqual(build(root).pending,[])
    assert.deepEqual(check(root).pending,[])
    for (const invalid of [source.replace('~~/','~/'),source.replace('~~/','@/'),
      source.replace('~~/','~~/nested/../'),source.replace('home.layout','other.layout'),
      source.replace('#content','#body'),source.replace('import AppLayout','import type AppLayout').replace('setup>','setup lang="ts">')]) {
      write(root,view,invalid)
      assert.deepEqual(build(root).pending,[view])
      assert.throws(()=>check(root),/pending slot/)
    }
  }
})

test('extended view grammar rejects ambiguous roots, dynamic pages and non-Vue declarations',t=>{
  const {root,project}=adopted(t,'App.vue',{dependencies:{vue:'3'}})
  const schema=JSON.parse(read(here,'../../schemas/project.schema.json'))
  const shape=new RegExp(schema.then.properties.pages.items.properties.view.pattern)
  for(const path of ['App.vue','app/app.vue','pages/home.vue','app/pages/nested/index.vue','src/views/Order.vue']) {
    assert.ok(shape.test(path),path)
  }
  for(const path of ['../App.vue','./App.vue','/App.vue','C:/App.vue','//share/App.vue','APP.vue',
    'app\\App.vue','pages/../App.vue','app//App.vue','app/plugins/a.vue','widgets/Banner.vue',
    'app/pages/[id].vue','pages/(group)/page.vue','pages/a/b/c/d/e/index.vue',
    'src//Page.vue','src/./Page.vue','src/.secret/Entry.vue','src/views/../Entry.vue']) {
    assert.equal(shape.test(path),false,path)
    const p=structuredClone(project)
    p.pages[0].view=path
    assert.throws(()=>validateProject(p),/INVALID_VIEW_PATH/)
    assert.throws(()=>validate(root,p),/Invalid view path/)
  }
  for(const path of ['src/UI-GEN/a.vue','pages/Components/a.vue','app/pages/NoDe_MoDuLes/deep.vue',
    'src/views/PrIvAte/a.vue','app/pages/secrets/a.vue','pages/con.vue','pages/LPT1/Item.vue']) {
    const p=structuredClone(project)
    p.pages[0].view=path
    assert.throws(()=>validateProject(p),/INVALID_VIEW_PATH/)
    assert.throws(()=>validate(root,p),/Invalid view path/)
  }
  for(const manifest of [{},{peerDependencies:{vue:'3'}},{dependencies:{nuxt:'2'}},
    {dependencies:{nuxt:'^4.0.0',vue:'^2.7.0'}},{dependencies:{vue:'3'},devDependencies:{vue:'2'}},
    {dependencies:{vue:'latest'}},{dependencies:{vue:'3 || 2'}},{dependencies:{nuxt:'workspace:*'}}]) {
    write(root,'package.json',JSON.stringify(manifest))
    assert.throws(()=>lock(root),/Vue/)
    assert.ok(!existsSync(join(root,'.ui-manager')))
    assert.ok(!existsSync(join(root,'src')))
  }
})

test('a linked page directory is never accepted even with a valid manifest',t=>{
  const {root,project}=adopted(t,'app/app.vue',{dependencies:{nuxt:'4'}})
  mkdirSync(join(root,'unrelated'))
  const original='<template><p>Unrelated</p></template>'
  write(root,'unrelated/index.vue',original)
  symlinkSync(join(root,'unrelated'),join(root,'app/pages'),process.platform==='win32'?'junction':'dir')
  // A host that materializes the link as a plain directory cannot exercise the guard at all.
  assert.ok(lstatSync(join(root,'app/pages')).isSymbolicLink(),'fixture needs a real directory link')
  project.pages[0].view='app/pages/index.vue'
  save(root,project)
  assert.throws(()=>build(root),/Linked path/)
  assert.equal(read(root,'unrelated/index.vue'),original)
  assert.ok(!existsSync(join(root,'src')))
})
