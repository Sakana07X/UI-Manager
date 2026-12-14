import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdtempSync,rmSync,realpathSync,lstatSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'
import {hash,json,prepare,reorder,root,save,scenarios,snapshot} from '../phase2/evaluation.fixtures.mjs'
import {cli,preparePrivatePalette} from './sync.fixture.mjs'

const suffix=process.platform==='win32'?'.exe':''
const station=realpathSync(join(root,'target'))
const spec=scenarios[0]
const pageId=spec.page
const privateId='locally-minted-teal'
const brief=dir=>join(dir,'.ui-manager.json')
const locked=dir=>join(dir,'.ui-manager/lock.json')
const digest=path=>hash(readFileSync(path))
const evidence=dir=>({business:snapshot(dir),generated:snapshot(dir,true),lock:digest(locked(dir)),input:digest(brief(dir))})

function setup(){
  assert(!lstatSync(join(root,'target')).isSymbolicLink())
  const tmp=mkdtempSync(join(station,'author-flow-'))
  const a=join(tmp,'first'),b=join(tmp,'second'),home=join(tmp,'home')
  for(const dir of [a,b]){prepare(dir,spec);cli(dir,home,'build')}
  function close(){
    if(dirname(realpathSync(tmp))===station&&/^author-flow-[A-Za-z0-9]{6}$/.test(basename(tmp)))rmSync(tmp,{recursive:true,maxRetries:3})
  }
  return {a,b,home,close}
}

function call(home,dir,name,args={},failure=false){
  const params={name,arguments:{workspaceDir:dir,...args}}
  const requests=[
    {id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'release-probe',version:'1'}}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/call',params}
  ].map(x=>JSON.stringify({jsonrpc:'2.0',...x})).join('\n')+'\n'
  const out=spawnSync(join(station,'debug','ui-manager-mcp'+suffix),['--workspace-dir',dir],{
    input:requests,timeout:60000,env:{...process.env,UI_MANAGER_HOME:home},windowsHide:true,encoding:'utf8'})
  assert.equal(out.status,0,out.stderr)
  assert.equal(out.stderr,'')
  const replies=out.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  assert.equal(replies.length,2)
  const rpc=replies[1]
  assert.equal(rpc.id,2)
  assert.equal(rpc.result?.isError,failure,JSON.stringify(rpc.error??rpc.result?.content))
  return rpc.result.structuredContent
}

test('page context → bounded component choice → compose → edit → binding diagnosis → repair, via CLI and MCP',t=>{
  const fixture=setup()
  t.after(fixture.close)
  const {a,b,home}=fixture
  const before=evidence(b)
  const summaries=[]
  for(const dir of [a,b]){
    const useCli=dir===a
    const run=(name,args={},fail=false)=>{
      if(!useCli)return call(home,dir,name,args,fail)
      const params=[name,...Object.entries(args).flatMap(([key,v])=>['--'+({pageId:'page',assetId:'asset'}[key]??key),v])]
      if(!fail)return cli(dir,home,...params)
      const out=spawnSync(join(station,'debug','ui-manager'+suffix),[...params,'--workspace-dir',dir,'--json'],{
        env:{...process.env,UI_MANAGER_HOME:home},encoding:'utf8',windowsHide:true,timeout:60000})
      assert(out.status>0)
      return JSON.parse(out.stderr)
    }
    const untouched=snapshot(dir)
    const context=run('context',{pageId})
    const task=context.task
    assert(context.complete&&context.rows.length&&context.rev&&task)
    assert.equal(context.page,pageId)
    const component=run('context',{pageId,task,assetId:'ui-switch'})
    assert.equal(component.path,'src/components/UiSwitch.vue')
    assert.equal(component.kind,'component')
    assert(component.props)
    const choice=run('context',{pageId,task,assetId:'uupm-ux-1'})
    assert.equal(choice.id,'uupm-ux-1')
    assert.equal(choice.source,'ui-ux-pro-max')
    assert.equal(choice.license,'MIT')
    assert.match(choice.ref,/^[a-f0-9]{40}$/)
    assert(choice.sourceKey&&choice.recommendation)
    const removed=run('context',{pageId,task,assetId:'responsive-table'},true)
    assert.match(JSON.stringify(removed),/ASSET_REMOVED/)
    assert(!JSON.stringify(removed).includes('recommendation'))
    const plan=run('compose',{pageId,task})
    assert.equal(plan.preview,true)
    assert.equal(digest(brief(dir)),before.input,'Preview must not edit the brief')
    reorder(dir,spec)
    const built=run('build',{task})
    assert.deepEqual(built.changed,['src/ui-gen/orders-list.layout.vue'])
    const delta=run('context',{pageId,task,since:context.rev})
    assert.equal(delta.mode,'delta')
    assert.equal(delta.set.rows[0][0],spec.first)
    const view=join(dir,context.view),raw=readFileSync(view,'utf8')
    assert(raw.includes('#toolbar'))
    writeFileSync(view,raw.replace('#toolbar','#unbound'))
    const issue=run('check',{task},true)
    assert.match(JSON.stringify(issue),/BINDING/)
    assert.match(JSON.stringify(issue),/toolbar/)
    assert.match(JSON.stringify(issue),/fix|修复/)
    writeFileSync(view,raw)
    const checked=run('check',{task})
    assert.equal(checked.exitCode,0)
    assert.equal(checked.blockers,0)
    assert.equal(checked.scope,pageId)
    assert.deepEqual(checked.skipped,[])
    assert.deepEqual(snapshot(dir),untouched)
    const measure=Object.fromEntries(Object.entries({context,choice,plan,built,delta,issue,checked}).map(([key,value])=>[key,Buffer.byteLength(JSON.stringify(value))]))
    t.diagnostic((useCli?'CLI':'MCP')+' structured payload bytes, not host or billed tokens: '+JSON.stringify(measure))
    assert.equal(choice.task,task)
    const {task:taskId,...selected}=choice
    summaries.push({output:snapshot(dir,true),choice:selected,rows:delta.set.rows,status:checked.status,scope:checked.scope,skipped:checked.skipped})
    if(useCli)assert.deepEqual(evidence(b),before)
  }
  assert.deepEqual(summaries[0],summaries[1])
})

test('private palette: explicit managed refresh, local provenance and isolated lock',t=>{
  const fixture=setup()
  t.after(fixture.close)
  const {a,b,home}=fixture
  const previous=evidence(a), other=evidence(b)
  preparePrivatePalette(a,home)
  const project=json(brief(a))
  project.palette.preset=privateId
  save(brief(a),project)
  const mismatch=call(home,a,'build',{},true)
  assert.match(JSON.stringify(mismatch),/lock|锁/i)
  assert.equal(digest(locked(a)),previous.lock)
  assert.deepEqual(snapshot(a,true),previous.generated)
  const applied=call(home,a,'build',{refresh:true})
  assert.equal(applied.build,'ok')
  assert.notEqual(digest(locked(a)),previous.lock)
  const palette=join(a,'.ui-manager/overrides/palettes',privateId+'.palette.json')
  const lock=readFileSync(locked(a),'utf8')
  assert(lock.includes(privateId)&&lock.includes(digest(palette)),'Expected an exact hash for the workspace overlay')
  assert.match(readFileSync(join(a,'src/ui-gen/tokens.css'),'utf8'),/--ui-brand:\s*#087f78/i)
  const mcp=call(home,a,'context',{pageId,assetId:privateId})
  assert.equal(mcp.origin,'private')
  assert.equal(mcp.selected,true)
  const direct=cli(a,home,'context','--page',pageId,'--asset',privateId)
  assert.equal(direct.origin,mcp.origin)
  assert.deepEqual(direct.brand,mcp.brand)
  const blocked=call(home,b,'context',{pageId,assetId:privateId},true)
  assert.match(JSON.stringify(blocked),/not found|不存在|未找到/i)
  const valid=evidence(a)
  const record=json(palette)
  record.modes.light.brand='#005050'
  save(palette,record)
  const drift=call(home,a,'build',{},true)
  assert.match(JSON.stringify(drift),/lock|锁|integrity|digest/i)
  assert.deepEqual(evidence(a),valid)
  assert.deepEqual(evidence(b),other)
  assert.deepEqual(snapshot(a),previous.business)
})
