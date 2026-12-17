import test from 'node:test'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import assert from 'node:assert/strict'
import {existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {desktop} from '../../tools/sync/private.mjs'
import {cli} from './sync.fixture.mjs'

const root=resolve(import.meta.dirname,'../..')
const mark='<svg viewBox="0 0 20 20"><script>ignored()</script><circle cx="10" cy="10" r="7" /></svg>'
const args={scope:'project',license:'owned',name:'round-mark',author:'Local designer'}
function setup(t) {
  const dir=mkdtempSync(join(root,'target/intake-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  const workspace=join(dir,'app'),home=join(dir,'data')
  mkdirSync(workspace)
  return {workspace,home}
}

const bsd=readFileSync(new URL('../../tools/windows/licenses/alloc-stdlib.txt',import.meta.url),'utf8')
const clauses={
  'MIT':'Permission is hereby granted, free of charge. Provided "as is" without warranty.',
  'Apache-2.0':'Apache License,\n Version 2.0\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n2. Grant of Copyright License.',
  'BSD-2-Clause':bsd.replace(/^3\. [^\r\n]+\r?\n/m,''),
  'BSD-3-Clause':bsd,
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

test('Unicode line and paragraph separators preserve private SVG attribution in the list',t=>{
  const env=setup(t)
  const act=(op,args)=>desktop({...env,op,args,source:mark,ext:'svg'})
  const notice='Copyright '+args.author+'\u2028Attribution\u2029'+clauses.ISC
  const {stagingId}=act('stage',{...args,license:'ISC',notice})
  const {id,paths}=act('commit',{stagingId})
  const [item]=act('list',{scope:'project'}).items
  assert.equal(item.id,id)
  assert.equal(item.author,args.author)
  assert.equal(item.license,'ISC')
  const [header]=readFileSync(join(env.workspace,paths[0]),'utf8').split(/\r?\n/)
  assert.equal(JSON.parse(header.slice(5,-4)).notice,notice)
})

test('missing temporary file does not replace the original unlink error',t=>{
  const env=setup(t)
  const act=(op,args)=>desktop({...env,op,args,source:mark,ext:'svg'})
  const {stagingId}=act('stage',args)
  const unlink=fs.unlinkSync
  const fault=t.mock.method(fs,'unlinkSync',path=>{
    unlink(path)
    if(path.includes('.round-mark.svg.')) throw Object.assign(Error('busy'),{code:'EBUSY',syscall:'unlink',path})
  })
  syncBuiltinESMExports()
  try { assert.throws(()=>act('commit',{stagingId}),{code:'EBUSY'}) }
  finally { fault.mock.restore(); syncBuiltinESMExports() }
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
