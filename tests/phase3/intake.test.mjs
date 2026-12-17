import test from 'node:test'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {build} from 'vite'
import vue from '@vitejs/plugin-vue'
import {withBrowser} from '../../tools/quality/browser.mjs'
import {desktop} from '../../tools/sync/private.mjs'
import {cli} from './sync.fixture.mjs'

const root=resolve(import.meta.dirname,'../..')
const binary=join(root,'target/debug/ui-manager'+(process.platform==='win32'?'.exe':''))
const mark='<svg viewBox="0 0 20 20"><script>ignored()</script><circle cx="10" cy="10" r="7" /></svg>'
const args={scope:'project',license:'owned',name:'round-mark',author:'Local designer'}
function setup(t) {
  const dir=mkdtempSync(join(root,'target/intake-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  const workspace=join(dir,'app'),home=join(dir,'data')
  mkdirSync(workspace)
  return {workspace,home}
}

test('desktop companion: read-only inventory, unique previews, cancellation, global isolation and conflict',t=>{
  const env=setup(t)
  const act=(op,params={},extra={})=>desktop({...env,op,args:params,...extra})
  assert.deepEqual(act('list',{scope:'project'}),{items:[],truncated:false})
  assert(!existsSync(env.home))
  const stage=()=>act('stage',args,{source:mark,ext:'svg'})
  const a=stage(),b=stage()
  assert.notEqual(a.stagingId,b.stagingId)
  assert.equal(a.sourceSha256.length,64)
  assert.equal(a.rows[0].status,'new')
  assert.equal(act('cancel',{stagingId:a.stagingId}).status,'cancelled')
  assert(!existsSync(join(env.workspace,'.ui-manager')))
  const c=stage()
  assert.equal(act('commit',{stagingId:b.stagingId}).status,'committed')
  assert.throws(()=>act('commit',{stagingId:c.stagingId}),/CONFLICT/)
  assert.equal(stage().status,'duplicate')
  assert.equal(act('list').items[0].id,'custom:round-mark')
  const user={workspace:env.home,source:'#015566',ext:'hex'}
  assert.throws(()=>act('stage',args,user),/INVALID_SCOPE/)
  const global=act('stage',{...args,scope:'user'},user)
  assert.throws(()=>act('commit',{stagingId:global.stagingId}),/WRONG_WORKSPACE/)
  assert.equal(act('commit',{stagingId:global.stagingId},{workspace:env.home}).status,'committed')
  assert.equal(act('list',{scope:'user'}).items.length,1)
  assert.equal(act('list',{scope:'project'}).items.length,1)
  assert.equal(act('list',{},user).items.length,1)
})

test('global private → digest-bound explicit copy → project-only Vue reproduction',t=>{
  const env=setup(t)
  const {workspace,home}=env
  const run=(...argv)=>cli(workspace,home,...argv)
  const act=(op,params={},extra={})=>desktop({...env,op,args:params,...extra})
  run('new','--target','vue3')
  run('build')
  const stage=act('stage',{...args,name:'private-cobalt',scope:'user'},{source:':root{--brand:#1064CE}',ext:'css',workspace:home})
  act('commit',{stagingId:stage.stagingId},{workspace:home})
  const item=act('list',{scope:'user'}).items[0]
  const global=join(home,item.path)
  const raw=readFileSync(global)
  assert(item.copyable)
  const {id,kind,sha256}=item
  const available=()=>JSON.parse(execFileSync(binary,['studio','read','--workspace-dir',workspace,'--json','--stdin'],{
    env:{...process.env,UI_MANAGER_HOME:home},encoding:'utf8',input:'{}',stdio:'pipe',windowsHide:true
  })).library.palettes.some(row=>row.id===id)
  assert(!available(),'A global-only import is not a reproducible Vue palette')
  const copy=()=>act('copy',{id,kind,sha256})
  const path=join(workspace,'.ui-manager/overrides/palettes/'+id+'.palette.json')
  assert.throws(()=>act('copy',{id:'../wrong',kind,sha256}),/INVALID_SCOPE/)
  const cancelled=copy()
  assert.equal(cancelled.status,'ready')
  assert.equal(cancelled.copiedFrom,'global')
  act('cancel',{stagingId:cancelled.stagingId})
  assert(!existsSync(path))
  const stale=copy()
  writeFileSync(global,Buffer.concat([raw,Buffer.from('\n')]))
  assert.throws(()=>act('commit',{stagingId:stale.stagingId}),/CONFLICT/)
  assert(!existsSync(path))
  act('cancel',{stagingId:stale.stagingId})
  writeFileSync(global,raw)
  const accepted=copy()
  act('commit',{stagingId:accepted.stagingId})
  assert.equal(copy().status,'duplicate')
  assert(available(),'Reviewed project copy should appear in Studio')
  assert.deepEqual(readFileSync(global),raw)
  const saved=JSON.parse(readFileSync(path,'utf8'))
  assert.equal(saved.rights.scope,'project')
  assert.equal(saved.rights.sourceSha256,stage.sourceSha256)
  assert.equal(saved.rights.copiedFromSha256,sha256)
  const file=join(workspace,'.ui-manager.json')
  const brief=JSON.parse(readFileSync(file,'utf8'))
  brief.palette.preset=id
  writeFileSync(file,JSON.stringify(brief))
  const cleanHome=join(workspace,'..','empty-data')
  cli(workspace,cleanHome,'build','--refresh')
  assert.match(readFileSync(join(workspace,'src/ui-gen/tokens.css'),'utf8'),/--ui-brand: #1064CE/i)
  assert(!existsSync(join(cleanHome,'user-registry/palettes/'+id+'.palette.json')))
})

test('manual material transfer: no execution, strict returned attribution, review and explicit second step',t=>{
  const {workspace,home}=setup(t)
  const run=(...argv)=>cli(workspace,home,...argv)
  run('new','--target','vue3')
  writeFileSync(join(workspace,'idea.vue'),'<script>throw Error(1)</script><template>Quiet motion</template>')
  const stage=run('source','stage','idea.vue','--license','owned','--author',args.author,'--name','quiet')
  assert.equal(stage.material,'Quiet motion')
  assert(!stage.handoff.includes(workspace))
  const payload=JSON.parse(stage.handoff.match(/^Example: (.+)$/m)[1])
  const submit=value=>{
    writeFileSync(join(workspace,'out.json'),JSON.stringify(value))
    return run('source','candidate',stage.stagingId,'--file','out.json')
  }
  assert.throws(()=>submit({...payload,kind:'component'}))
  assert.throws(()=>submit({...payload,script:'untrusted code'}))
  assert.throws(()=>submit({...payload,provenance:[{...payload.provenance[0],author:'Another person'}]}))
  const result=submit(payload)
  assert.equal(result.status,'ready')
  assert.equal(result.candidate.rights.materialSha256,stage.sourceSha256)
  const file=join(workspace,result.rows[0].path)
  assert(!existsSync(file))
  assert.throws(()=>run('source','commit',stage.stagingId))
  assert.equal(run('source','commit',result.stagingId).status,'committed')
  assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),result.candidate)
})

async function rendered(workspace,selector) {
  await build({root:workspace,configFile:false,logLevel:'error',plugins:[vue()],build:{outDir:'dist'}})
  await withBrowser(async page=>{
    await page.route('http://ui.local/**',route=>{
      const key=new URL(route.request().url()).pathname
      assert(/^\/[a-z0-9./_-]*$/i.test(key)&&!key.includes('..'))
      return route.fulfill({path:join(workspace,'dist',key==='/'?'index.html':key.slice(1))})
    })
    await page.goto('http://ui.local/')
    const svg=page.locator(selector)
    await svg.waitFor()
    await page.waitForFunction(s=>document.querySelector(s+' use')?.getBBox().width>0,selector,{timeout:3500})
    assert.equal(await svg.getAttribute('aria-hidden'),'true')
  })
}

test('actual project SVG → search → Studio diff → approved generation → browser → undo',async t=>{
  const {workspace,home}=setup(t)
  const run=(...argv)=>cli(workspace,home,...argv)
  run('new','--target','vue3')
  run('build')
  const read=file=>readFileSync(join(workspace,file),'utf8')
  const view=read('src/views/HomeView.vue'),layout=read('src/ui-gen/home.layout.vue')
  writeFileSync(join(workspace,'mark.svg'),mark)
  const preview=run('source','stage','mark.svg','--license','owned','--author',args.author,'--name',args.name)
  assert.equal(run('source','commit',preview.stagingId).status,'committed')
  assert.equal(run('icon','search','round-mark').items[0].id,'custom:round-mark')
  assert.equal(run('icon','search','自定义').items[0].id,'custom:round-mark')
  const studio=(op,payload)=>JSON.parse(execFileSync(binary,['studio',op,'--workspace-dir',workspace,'--json','--stdin'],{
    env:{...process.env,UI_MANAGER_HOME:home},encoding:'utf8',input:JSON.stringify(payload),stdio:'pipe',windowsHide:true
  }))
  const {revision:base,draft}=studio('read',{})
  const block=draft.pages[0].regions.main[0].blocks[0]
  for(const invalid of ['foreign:icon','custom:missing','custom:x" v-html="bad']) {
    block.icon=invalid
    assert.throws(()=>studio('preview',{base,draft}))
  }
  block.icon=preview.id
  const check=studio('preview',{base,draft})
  assert(check.lockChanged)
  assert.throws(()=>studio('apply',{base,draft,review:check.review,approved:false}))
  assert.equal(read('src/ui-gen/home.layout.vue'),layout)
  const applied=studio('apply',{base,draft,review:check.review,approved:true})
  assert.match(read('src/ui-gen/home.layout.vue'),/data-ui-icon="custom:round-mark"/)
  assert(!read('src/ui-gen/icons-sprite.svg').includes('ignored'))
  assert(JSON.parse(read('.ui-manager/lock.json')).assets.some(row=>row.path==='overrides/icons/round-mark.svg'))
  assert.equal(read('src/views/HomeView.vue'),view)
  assert.deepEqual(run('context','--page','home').blockIcons,{content:preview.id})
  await rendered(workspace,'[data-ui-icon="custom:round-mark"]')
  const undo=studio('preview',{base:applied.revision,undo:true})
  studio('undo',{base:undo.base,review:undo.review,approved:true})
  assert.equal(read('src/ui-gen/home.layout.vue'),layout)
  assert.equal(read('src/views/HomeView.vue'),view)
})

test('HTML renders a real project symbol, refuses changed SVG and missing pack keys',async t=>{
  const {workspace,home}=setup(t)
  const run=(...argv)=>cli(workspace,home,...argv)
  run('new','--target','html')
  const read=file=>readFileSync(join(workspace,file),'utf8')
  const view=read('src/views/HomeView.html')
  writeFileSync(join(workspace,'mark.svg'),mark)
  const staged=run('source','stage','mark.svg','--license','owned','--author',args.author,'--name',args.name)
  const file=run('source','commit',staged.stagingId).paths[0]
  const brief=JSON.parse(read('.ui-manager.json'))
  const select=id=>{
    brief.pages[0].regions.main[0].blocks[0].icon=id
    writeFileSync(join(workspace,'.ui-manager.json'),JSON.stringify(brief))
  }
  select(staged.id)
  assert.throws(()=>run('build'))
  run('build','--refresh')
  assert.equal(run('context','--page','home').blockIcons.content,staged.id)
  assert.equal(run('icon','search','round-mark').items[0].id,staged.id)
  const sprite=read('src/ui-gen/icons-sprite.svg')
  assert.match(sprite,/symbol id="custom:round-mark"/)
  assert(!sprite.includes('ignored'))
  await withBrowser(async page=>{
    await page.route('http://ui.local/**',route=>{
      const key=new URL(route.request().url()).pathname
      assert(/^\/[a-z0-9./_-]*$/i.test(key)&&!key.includes('..'))
      return route.fulfill({path:join(workspace,'src/ui-gen',key==='/'?'index.html':key.slice(1))})
    })
    await page.goto('http://ui.local/')
    const use=page.locator('[data-ui-icon="custom:round-mark"] use')
    await use.waitFor({timeout:3500})
    assert(await use.evaluate(el=>el.getBBox().width>0))
  })
  writeFileSync(join(workspace,file),read(file).replace('<circle','<circle onclick="alert(1)"'))
  assert.throws(()=>run('build'))
  assert.throws(()=>run('build','--refresh'))
  assert.equal(read('src/ui-gen/icons-sprite.svg'),sprite)
  select('tabler:missing')
  assert.throws(()=>run('build','--refresh'))
  select('tabler:plus')
  run('build','--refresh')
  assert.match(read('src/ui-gen/icons-sprite.svg'),/symbol id="tabler:plus"/)
  assert.equal(read('src/views/HomeView.html'),view)
})

const clauses={
  'MIT':'Permission is hereby granted, free of charge. Provided "as is" without warranty.',
  'Apache-2.0':'Apache License,\n Version 2.0\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n2. Grant of Copyright License.',
  'BSD-2-Clause':'Redistribution and use in source and binary forms\n1. Redistributions of source code must retain this disclaimer.\n2. Redistributions in binary form must reproduce this disclaimer.',
  'BSD-3-Clause':'Redistribution and use in source and binary forms\n1. Redistributions of source code must retain this disclaimer.\n2. Redistributions in binary form must reproduce this disclaimer.\n3. Neither the name of the copyright holder nor the names of its contributors',
  'ISC':'Permission to use, copy, modify, and/or distribute this software.\nTHE AUTHOR DISCLAIMS ALL WARRANTIES.',
  'CC-BY-4.0':'Creative Commons Attribution 4.0 International Public License\nBy exercising the Licensed Rights.\nSection 3 – License Conditions.',
}
for (const [license,body] of Object.entries(clauses)) {
  test('private attribution through CLI, list and desktop copy · '+license,t=>{
    const {workspace,home}=setup(t)
    const run=(...argv)=>cli(workspace,home,...argv)
    run('new','--target','vue3')
    const file='sample.hex'
    writeFileSync(join(workspace,file),'#123456')
    const stage=()=>run('source','stage',file,'--scope','user','--author',args.author,'--license',license)
    assert.throws(stage)
    writeFileSync(join(workspace,file+'.license.txt'),args.author)
    assert.throws(stage)
    const notice='Copyright '+args.author+' · '+license+'\n'+body
    writeFileSync(join(workspace,file+'.license.txt'),notice)
    run('source','commit',stage().stagingId)
    const act=(op,data,extra)=>desktop({workspace,home,op,args:data,...extra})
    const [{id,kind,sha256}]=act('list',{scope:'user'}).items
    const copy=act('copy',{id,kind,sha256})
    assert.equal(copy.license,license)
    const saved=act('commit',{stagingId:copy.stagingId})
    const asset=JSON.parse(readFileSync(join(workspace,saved.paths[0]),'utf8'))
    assert.equal(asset.rights.notice,notice)
    assert.equal(asset.rights.license,license)
    assert.equal(asset.provenance[0].license,license)
    const wrong=license==='BSD-3-Clause'?'BSD-2-Clause':license==='BSD-2-Clause'?'BSD-3-Clause':license==='MIT'?'ISC':'MIT'
    for(const invalid of [undefined,'   ',args.author,body,'Copyright '+args.author+' '+clauses[wrong],notice+'界'.repeat(22000)]){
      assert.throws(()=>act('stage',{...args,license,notice:invalid},{source:'#123456',ext:'hex'}),/MIT_NOTICE_REQUIRED/)
    }
  })
}

test('unsupported or combined licenses cannot authorize private staging',t=>{
  const env=setup(t)
  for(const license of ['unknown','ISC AND MIT','mit']){
    assert.throws(()=>desktop({...env,op:'stage',args:{...args,license},source:'#123456',ext:'hex'}),/RIGHTS_REQUIRED/)
  }
})

for (const failure of ['lock','stage','both','temporary']) {
  test('published private asset survives cleanup failure · '+failure,t=>{
    const env=setup(t)
    const act=(op,args)=>desktop({...env,op,args,source:mark,ext:'svg'})
    const {stagingId}=act('stage',args)
    const stage=join(env.home,'staging/private',stagingId+'.json')
    const lock=join(env.workspace,'.ui-manager/overrides/import-lock.tmp')
    const unlink=fs.unlinkSync
    let attempts=0
    const fault=t.mock.method(fs,'unlinkSync',path=>{
      const matches=(path===lock && ['lock','both'].includes(failure)) ||
        (path===stage && ['stage','both'].includes(failure)) ||
        (failure==='temporary' && path.includes('.round-mark.svg.') && !attempts++)
      if(matches)throw Object.assign(Error('busy'),{syscall:'unlink',path})
      return unlink(path)
    })
    syncBuiltinESMExports()
    let receipt
    try { receipt=act('commit',{stagingId}) }
    finally { fault.mock.restore(); syncBuiltinESMExports() }
    assert.equal(receipt.status,'committed')
    assert.equal(receipt.cleanupWarning,true)
    assert.equal(receipt.id,'custom:round-mark')
    assert.equal(act('list',{}).items[0].id,receipt.id)
    assert.equal(existsSync(lock),['lock','both'].includes(failure))
    assert.equal(existsSync(stage),['stage','both'].includes(failure))
    assert.equal(!!receipt.stageCleanupPending,existsSync(stage))
    if(existsSync(stage))assert.equal(act('cancel',{stagingId}).status,'cancelled')
  })
}
