import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {basename, dirname, join} from 'node:path'
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {build} from '../../packages/target-vue3/dist/index.js'
import {desktop, hash, json, prepare, reorder, root, scenarios, snapshot} from './evaluation.fixtures.mjs'

const where=fileURLToPath(new URL('.', import.meta.url))
const target=join(root,'target')
assert(!lstatSync(target).isSymbolicLink(), 'Use a local project target directory')
const binary=name=>join(target,'debug',name+(process.platform==='win32'?'.exe':''))
const cli=binary('ui-manager'), mcp=binary('ui-manager-mcp')
for(const file of [cli,mcp]) assert(existsSync(file),'Build both binaries first: cargo build --offline --locked --workspace')
const requested=process.argv.slice(2)
const selected=[...scenarios,desktop].filter(s=>requested.length===0||requested.includes(s.page))
assert(!requested.length||selected.length===requested.length,'Expected distinct scenario IDs')
const pending=[]
function scratch(){
  const dir=mkdtempSync(join(realpathSync(target),'phase2-eval-'))
  pending.push(dir)
  return dir
}
const temp=scratch()
const env={...process.env,UI_MANAGER_HOME:join(temp,'state'),npm_config_offline:'true'}
const bytes=s=>Buffer.byteLength(s)

function command(dir,args,expectedFailure=false){
  const out=spawnSync(cli,[...args,'--json'],{cwd:dir,env,encoding:'utf8',timeout:90000,windowsHide:true})
  if(out.error) throw out.error
  if(expectedFailure){
    assert(out.status>0,'Expected a nonzero result for the negative probe')
    assert.equal(out.stdout,'')
    return JSON.parse(out.stderr)
  }
  assert.equal(out.status,0,args[0]+': '+out.stderr.slice(0,400))
  assert.equal(out.stderr,'','Unexpected stderr: '+out.stderr.slice(0,180))
  return {command:['ui-manager',...args,'--json'].join(' '), data:JSON.parse(out.stdout), text:out.stdout.trim()}
}

async function openServer(dirs,version='2025-11-25'){
  const child=spawn(mcp,dirs.flatMap(dir=>['--workspace-dir',dir]),{cwd:root,env,windowsHide:true})
  let errors=''
  const closed=once(child,'close')
  const timer=setTimeout(()=>child.kill(),120000)
  child.stderr.setEncoding('utf8').on('data',s=>{errors+=s})
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
  let next=0
  async function request(method,params={}){
    const id=++next
    const msg=JSON.stringify({jsonrpc:'2.0',id,method,params})
    child.stdin.write(msg+'\n')
    const line=await lines.next()
    assert(!line.done,method+' terminated: '+errors.slice(0,200))
    const result=JSON.parse(line.value)
    assert.equal(result.jsonrpc,'2.0')
    assert.equal(result.id,id)
    assert.equal(result.error,undefined,method+' '+JSON.stringify(result.error))
    return {result:result.result,request:msg,response:line.value}
  }
  async function close(){
    child.stdin.end()
    const [code]=await closed
    clearTimeout(timer)
    assert.equal(code,0)
    assert.equal(errors,'')
    assert((await lines.next()).done,'Unexpected non-protocol stdout')
  }
  try {
    const init=await request('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'evaluation',version:'1'}})
    assert.equal(init.result.protocolVersion,version)
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n')
    const registration=await request('tools/list')
    assert.deepEqual(registration.result.tools.map(x=>x.name).sort(),
      ['build','check','compose','context','icon_search','motion_get','review_pull','review_resolve'])
    return {close,registration,async call(dir,name,args={},failure=false){
      const rpc=await request('tools/call',{name,arguments:{workspaceDir:dir,...args}})
      const {result}=rpc
      assert.equal(result.isError,failure,name+': '+result.content[0].text.slice(0,350))
      assert.equal(result.content[0].type,'text')
      if(version<'2025-06-18') assert(!result.structuredContent)
      else assert(result.structuredContent)
      const {_meta,...payload}=result
      assert.equal(_meta['ui-manager/resultBytes'],bytes(JSON.stringify(payload)))
      return {...rpc,data:result.structuredContent??JSON.parse(result.content[0].text)}
    }}
  } catch(e){child.kill();clearTimeout(timer);throw e}
}

// Ignore only per-run identity. Do not hide diagnostics, changes, scope,
// skipped checks, or the actual generated files.
function comparable(value){
  if(!value||typeof value!=='object') return value
  const result={...value}
  for(const field of ['entry','via','task','receipt','rev','revision','base','projectId','elapsedMs'])delete result[field]
  return result
}
function equal(left,right,step){
  assert.deepEqual(comparable(left),comparable(right),step+' CLI/MCP mismatch')
}

async function measure(spec) {
  const a=spec.first?join(temp,spec.page+'-cli'):scratch(), b=spec.first?join(temp,spec.page+'-mcp'):scratch()
  for (const dir of [a,b]) {
    prepare(dir,spec)
    if(spec.page==='orders-list'){
      // A private, test-only transition exercises the getter without restoring
      // a retired default or changing the product's empty transition palette.
      const transitions=join(dir,'.ui-manager/overrides/transitions')
      mkdirSync(transitions,{recursive:true})
      const frame={durationMs:90,opacity:1}
      writeFileSync(join(transitions,'probe-only.transition.json'),JSON.stringify({
        schemaVersion:1,id:'probe-only',kind:'transition',version:'0.1.0',pack:'private',private:true,
        title:{zh:'工作区测试',en:'Workspace test'},enter:frame,leave:frame,reduced:{durationMs:0},
        provenance:[{sourceId:'fixture',license:'owned',author:'Test fixture'}]
      }))
    }
    assert.deepEqual(snapshot(dir,true),{})
    if(spec.first)build(dir) // establish a normal, already-generated starting layout
  }
  const before=snapshot(a), lock=hash(readFileSync(join(a,'.ui-manager/lock.json')))
  assert.deepEqual(snapshot(b),before)
  const client=await openServer([b,a])
  const trace={page:spec.page,source:spec.original?'repository':'synthetic',cli:[],mcp:[],registration:client.registration.response}
  const pair=async (cmd,name,args,step)=>{
    const l=command(a,cmd)
    const r=await client.call(b,name,args)
    equal(l.data,r.data,spec.page+'/'+step)
    trace.cli.push({cmd:l.command,response:l.text,step})
    trace.mcp.push({cmd:r.request,response:r.response,content:JSON.stringify(r.result.content),
      structured:JSON.stringify(r.result.structuredContent),step})
    return [l.data,r.data]
  }
  try{
    const [l,r]=await pair(['context','--page',spec.page],'context',{pageId:spec.page},'context')
    assert(l.task&&r.task&&l.rev&&r.rev)
    assert.equal(l.page,spec.page)
    assert.equal(l.mode,'full')
    assert.equal(l.complete,true)
    assert.notEqual(l.task,r.task)
    if(spec.first) for(const dir of [a,b])reorder(dir,spec)
    const [built]=await pair(['build','--task',l.task],'build',{task:r.task},'build')
    assert(Object.keys(snapshot(a,true)).length>0)
    assert.deepEqual(snapshot(a,true),snapshot(b,true))
    if(spec.first){
      assert.deepEqual(built.changed,['src/ui-gen/'+spec.page+'.layout.vue'])
      const [diff]=await pair(['context','--page',spec.page,'--since',l.rev,'--task',l.task],
        'context',{pageId:spec.page,since:r.rev,task:r.task},'delta')
      assert.equal(diff.base,l.rev)
      assert.equal(diff.mode,'delta')
      assert.equal(diff.set.rows[0][0],spec.first)
      const rows=Object.assign({},l,diff.set).rows
      const current=command(a,['context','--page',spec.page])
      assert.deepEqual(current.data.rows,rows)
      trace.fullAlternative=current.text
    }
    const scope=spec.first?{}:{all:true}
    const [checked,peer]=await pair(['check',...(!spec.first?['--all']:[]),'--task',l.task],
      'check',{task:r.task,...scope},'check')
    assert.equal(checked.via,'cli')
    assert.equal(peer.via,'mcp')
    assert.equal(checked.exitCode,0)
    assert.equal(checked.blockers,0)
    assert.deepEqual(checked.skipped,[])
    assert.equal(checked.scope,spec.first?spec.page:'all')
    trace.scope=checked.scope
    trace.skipped=checked.skipped??checked.notRun??checked.unchecked??null
    for(const dir of [a,b]){
      assert.deepEqual(snapshot(dir),before,spec.preserve)
      assert.equal(hash(readFileSync(join(dir,'.ui-manager/lock.json'))),lock)
    }
    if(spec.page==='orders-list'){
      const unchanged=()=>[a,b].map(dir=>[
        snapshot(dir),snapshot(dir,true),
        ...['.ui-manager.json','.ui-manager/lock.json','.ui-manager/generated.json'].map(name=>hash(readFileSync(join(dir,name))))
      ])
      const inputs=unchanged()
      const preview=await client.call(b,'compose',{pageId:spec.page})
      assert.equal(preview.data.preview,true)
      equal(command(a,['compose','--page',spec.page]).data,preview.data,'compose')
      assert.deepEqual(unchanged(),inputs,'compose may not edit project files')
      // A cursor is bound to one workspace. Compare the full payloads page by
      // page and verify that even an otherwise identical peer cannot reuse it.
      const search=async (query,limit)=>{
        const cmd=['icon','search',query,'--limit',String(limit)]
        const args={query,limit}
        let cliCursor,peerCursor
        const ids=[]
        do {
          const left=command(a,[...cmd,...(cliCursor?['--cursor',cliCursor]:[])]).data
          const right=(await client.call(b,'icon_search',{...args,...(peerCursor?{cursor:peerCursor}:{})})).data
          const {cursor:c,...cliPage}=left,{cursor:p,...peerPage}=right
          equal(cliPage,peerPage,'icon_search')
          assert.equal(Boolean(c),!left.complete)
          assert.equal(Boolean(p),!right.complete)
          if(c){
            assert.notEqual(c,p)
            assert.match(JSON.stringify(command(a,[...cmd,'--cursor',p],true)),/STALE_CURSOR/)
            assert.match(JSON.stringify((await client.call(b,'icon_search',{...args,cursor:c},true)).result.content),/STALE_CURSOR/)
          }
          for(const item of left.items){
            assert(!ids.includes(item.id))
            ids.push(item.id)
          }
          cliCursor=c
          peerCursor=p
        }while(cliCursor)
        return ids
      }
      assert.equal((await search('搜索',6))[0],'lucide:search')
      assert((await search('lucide',4)).length>4)
      for(const [cmd,name,params] of [
        [['motion','get','probe-only'],'motion_get',{assetId:'probe-only'}],
        [['review','pull','--page',spec.page],'review_pull',{pageId:spec.page}],
      ]) equal(command(a,cmd).data,(await client.call(b,name,params)).data,name)
      const retired=command(a,['motion','get','slide-x'],true)
      const unavailable=await client.call(b,'motion_get',{assetId:'slide-x'},true)
      for(const failure of [retired,unavailable.result.content]){
        assert.match(JSON.stringify(failure),/Motion not found|ASSET_REMOVED/)
      }
      const legacy=await openServer([b],'2025-03-26')
      try{
        const response=await legacy.call(b,'context',{pageId:spec.page})
        equal(command(a,['context','--page',spec.page]).data,response.data,'text-only')
      }finally{await legacy.close()}
      const note=command(b,['review','add','--page',spec.page,'--slot','toolbar','--message','Verify toolbar placement']).data
      const open=await client.call(b,'review_pull',{pageId:spec.page})
      assert.equal(open.data.items[0].reviewId,note.reviewId)
      const again=await client.call(b,'check',{pageId:spec.page})
      const done=await client.call(b,'review_resolve',{reviewId:note.reviewId,revision:again.data.rev,receipt:again.data.receipt})
      assert.equal(done.data.status,'resolved')
      assert.deepEqual((await client.call(b,'review_pull',{pageId:spec.page})).data.items,[])
      assert.deepEqual(unchanged(),inputs,'Review must not edit project files')
    }
    // One otherwise-valid source with a mandatory slot removed, after measuring
    // the clean path. This is a known-defect probe, not a general recall score.
    const page=json(join(a,'.ui-manager.json')).pages.find(p=>p.id===spec.page)
    const view=join(a,page.view), input=readFileSync(view,'utf8')
    const id=page.regions.main[0].blocks[0].id
    const broken=input.replace('<template #'+id+'>','<template #deliberately-absent>')
    assert.notEqual(input,broken,'Fixture lacks named slot '+id)
    writeFileSync(view,broken)
    const err=command(a,['check',...(spec.first?[]:['--all']),'--task',l.task],true)
    assert.match(JSON.stringify(err),/slot|UI00[1-9]|binding|missing|stale/i)
    trace.probe=err.code
    console.log(spec.page,'parity: ok, files:',Object.keys(snapshot(b,true)).length,'first check: ok, missing-slot probe:',err.code)
    return trace
  } finally {await client.close()}
}

try {
  const traces=[]
  for(const spec of selected) traces.push(await measure(spec))
  const python=process.env.UI_MANAGER_PYTHON||process.env.PYTHON||(process.platform==='win32'?'py':'python3')
  const out=spawnSync(python,[...(python==='py'?['-3']:[]),'-B',join(where,'evaluation.tokens.py')],{
    input:JSON.stringify(traces),encoding:'utf8',windowsHide:true,env:{...env,PYTHONUTF8:'1'},timeout:30000
  })
  if(out.error)throw out.error
  process.stdout.write(out.stdout)
  if(out.stderr)process.stderr.write(out.stderr)
  process.exitCode=out.status??1
} finally {
  for (const dir of pending) if(dirname(realpathSync(dir))===realpathSync(target)&&/^phase2-eval-[a-zA-Z0-9]{6}$/.test(basename(dir))){
    rmSync(dir,{recursive:true,maxRetries:3})
  }
}
