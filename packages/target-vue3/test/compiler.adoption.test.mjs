import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {validateProject} from '../../../schemas/validate.mjs'
import {scan} from '../dist/scan.js'
import {build, check, lock, repair, validate} from '../dist/index.js'
import {fixture, here, read, save, settings, state, sum, write} from './compiler.support.mjs'

const cases = [
  ['App.vue',{dependencies:{vue:'^3.5.0'}}],
  ['app.vue',{devDependencies:{vue:'~3.4'}}],
  ['app/App.vue',{dependencies:{vue:'3.x'}}],
  ['app/app.vue',{devDependencies:{nuxt:'4'}}],
  ['pages/index.vue',{dependencies:{nuxt:'^3.12.0'}}],
  ['app/pages/index.vue',{dependencies:{nuxt:'^4.2.0'}}],
  ['app/pages/one/two/three/four/list-view.vue',{devDependencies:{nuxt:'4.1.0'}}],
]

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

// One case per declared entry file: adopt it, then confirm nothing is written before binding.
function seedAdoption(t,view,manifest) {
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
  return {root,project,before}
}

function bindAdoption(root,project,view,manifest,before) {
  const path='../'.repeat(view.split('/').length-1)||'./'
  const bound='<script setup>import AppLayout from "'+path+'src/ui-gen/home.layout.vue"</script>\n'+before
  write(root,view,bound)
  assert.deepEqual(build(root).pending,[])
  assert.deepEqual(check(root).pending,[])
  const hashes=scan(root,project,true).hashes
  assert.equal(hashes.get(join(root,view)),sum(bound))
  assert.equal(hashes.get(join(root,'package.json')),sum(JSON.stringify(manifest)))
  return bound
}

function staleAdoption(root,project,view,bound,before) {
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

test('only declared Vue 3 and Nuxt 3/4 entry files are inputs; imports and slots must match',t=>{
  for(const [view,manifest] of cases) {
    const {root,project,before}=seedAdoption(t,view,manifest)
    const bound=bindAdoption(root,project,view,manifest,before)
    staleAdoption(root,project,view,bound,before)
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
