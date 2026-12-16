// Four portable local jobs. Only built projects and isolated fixtures are exercised.
import {tree as releaseTree} from '../../tools/packager/release.mjs'
import {assertExactInputs,verifyRendererFiles,engine,design} from '../../tools/quality/knowledge.mjs'
import {verifyBytes} from '../../tools/quality/payload.mjs'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {gunzipSync} from 'node:zlib'
import {join,basename,dirname} from 'node:path'
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createHash,verify} from 'node:crypto'

const root=fileURLToPath(new URL('../../',import.meta.url))
const cli=process.env.npm_execpath??join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')
const env={...process.env,npm_config_offline:'true',npm_config_fund:'false',npm_config_audit:'false',
  CARGO_NET_OFFLINE:'true',UI_MANAGER_REQUIRE_COMPILED:'1'}
function run(exe,args){
  const result=spawnSync(exe,args,{cwd:root,env,stdio:'inherit',timeout:520000,windowsHide:true})
  if(result.error)throw result.error
  assert.equal(result.status,0,'Failed: '+args.join(' '))
}
const node=(...args)=>run(process.execPath,args)
const npm=(script,...args)=>node(cli,'run',script,...args)
const cargo=(...args)=>run('cargo',[...args,'--locked','--offline'])
const sha=data=>createHash('sha256').update(data).digest('hex')
// The native desktop host targets Windows x64; other platforms intentionally skip its checks.
const windowsHost=process.platform==='win32'
function publicOnly(content,label){
  verifyBytes(content,label)
  for(const marker of ['locally-minted-teal','.ui-manager/overrides/palettes/locally-minted','plan-v35/ui_manager_agent.md','skills/ui-manager/SKILL.md']){
    assert(!content.includes(marker),'Private content in '+label)
  }
}
function registryEntry(path,raw,ids,shapes){
  if(path===engine||!path.endsWith('.json'))return
  const {id,title,summary,tags,provenance,...structure}=JSON.parse(raw)
  assert(id&&!ids.has(id),'Duplicate registry id: '+id)
  ids.add(id)
  assert(provenance?.length&&provenance.every(p=>p.author&&p.sourceId),'Missing provenance: '+id)
  const key=sha(JSON.stringify(structure))
  shapes.set(key,[...(shapes.get(key)??[]),id])
}
function candidate(){
  const base=join(root,'target/packages/local')
  const portable=join(root,'target/packages/portable')
  const data=readFileSync(join(base,'manifest.json'))
  assert(verify(null,data,readFileSync(join(base,'manifest-public.pem')),readFileSync(join(base,'manifest.sig'))),'Candidate signature mismatch')
  const manifest=JSON.parse(data)
  const seen=new Set(), ids=new Set(), shapes=new Map()
  let core=0,knowledge=0,expanded=0
  const expected=releaseTree(), payload=[]
  assert.deepEqual(manifest.files.map(row=>row.path),expected.map(([name])=>name))
  for(const row of manifest.files){
    const path=row.path
    assert(!seen.has(path))
    assert(!/(^|\/)(?:\.ui-manager|user-registry|tests|benchmarks|\.env|staging|node_modules|apps|private|docs|overrides)(?:\/|$)/i.test(path),path)
    seen.add(path)
    const raw=readFileSync(join(portable,path))
    assert.equal(raw.length,row.bytes)
    assert.equal(sha(raw),row.sha256,path)
    publicOnly(raw,path)
    payload.push([path,raw])
    if(path.startsWith('registry/core/')){
      core+=raw.length
      registryEntry(path,raw,ids,shapes)
    }
    if(path.startsWith(design))knowledge+=raw.length
    expanded+=raw.length
  }
  assert(core>0&&core<500000&&knowledge>0&&ids.size===4)
  assertExactInputs(payload,expected)
  assert.equal(expanded,manifest.expandedBytes)
  verifyArtifacts(base,manifest)
  const sizes = rendererSizes()
  console.log({core,knowledge,...sizes,expanded,ids:ids.size,similar:[...shapes.values()].filter(v=>v.length>1),
    artifacts:manifest.artifacts.map(a=>[a.kind,a.bytes])})
}
function verifyArtifacts(base,manifest){
  assert.deepEqual(manifest.artifacts.map(a=>a.kind).sort(),['cli','components','core','vue3'])
  for(const artifact of manifest.artifacts){
    assert.equal(artifact.file,basename(artifact.file))
    const raw=readFileSync(join(base,artifact.file))
    assert.equal(raw.length,artifact.bytes)
    assert.equal(sha(raw),artifact.sha256)
    publicOnly(artifact.kind==='cli'?raw:gunzipSync(raw,{maxOutputLength:32*1024*1024}),artifact.file)
  }
  assert.throws(()=>publicOnly(Buffer.from('locally-minted-teal'),'probe'),/Private content/)
}
function rendererSizes(){
  const desktop=join(root,'apps/desktop/dist')
  const renderer=[]
  let desktopBytes=0, iconBytes=0
  for(const entry of readdirSync(desktop,{recursive:true,withFileTypes:true})){
    assert(!entry.isSymbolicLink())
    if(!entry.isFile())continue
    const content=readFileSync(join(entry.parentPath,entry.name))
    assert(!entry.name.endsWith('.map'),'Debug source map in production')
    if(entry.name.endsWith('.js'))assert(content.length<500*1024,'Oversized desktop chunk: '+entry.name)
    publicOnly(content,entry.name)
    renderer.push([join(entry.parentPath,entry.name).slice(desktop.length+1).replaceAll('\\','/'),content])
    desktopBytes+=content.length
    if(/\.(svg|png|ico)$/i.test(entry.name))iconBytes+=content.length
  }
  assert(desktopBytes>0)
  verifyRendererFiles(renderer)
  return {desktopBytes,iconBytes}
}

const jobs={
  'gate-license-and-provenance'(){
    node('tools/quality/component-notices.mjs')
    npm('build:vue')
    cargo('build','--workspace')
    npm('schema:selfcheck')
    npm('test:assets')
    npm('test:sync')
    node('--test','tests/phase3/intake.test.mjs')
  },
  'gate-schema-and-vue-compile'(){
    npm('build:vue')
    npm('test:recipes')
    npm('typecheck','-w','@ui-manager/components')
    npm('test','-w','@ui-manager/components')
    npm('build:desktop')
    // The desktop host embeds apps/desktop/dist at compile time and has its own lockfile.
    // Do not use cargo(): it appends --locked --offline after --, passing them to clippy-driver.
    if(windowsHost)run('cargo',[
      'clippy','--manifest-path','apps/desktop/src-tauri/Cargo.toml',
      '--all-targets','--offline','--locked','--','-D','warnings',
    ])
    node('node_modules/vue-tsc/bin/vue-tsc.js','--noEmit','-p','apps/desktop/tsconfig.json')
    // The motion contract drives the real CLI, so this gate builds it instead of assuming an earlier one did.
    cargo('build','-p','ui-manager-cli')
    node('--test','tests/phase3/motion.test.mjs')
  },
  'gate-size-and-dedup'(){
    npm('build:vue')
    npm('build:desktop')
    npm('pack:local')
    candidate()
  },
  'gate-rust-and-ts-tests'(){
    npm('build:vue')
    cargo('build','--workspace')
    cargo('test','--workspace')
    // Matrix jobs run in separate checkouts. A previous gate cannot supply dist.
    npm('build:desktop')
    if(windowsHost)cargo('test','--manifest-path','apps/desktop/src-tauri/Cargo.toml')
    npm('test:vue')
    npm('test:knowledge')
    npm('browser','-w','@ui-manager/components')
    node('--test','tests/phase3/motion.browser.test.mjs','tests/phase3/gates.workflow.test.mjs')
    node('tests/phase2/connect.browser.mjs')
    node('tests/phase4/project-picker.mjs')
    node('--test','tests/phase4/dsh-discovery.test.mjs','tests/phase4/branding.test.mjs')
    node('--test','tests/phase4/expert.browser.mjs')
    node('--test','tests/phase4/workbench.browser.test.mjs')
    node('--test','tests/phase4/dogfood.m3.test.mjs')
    node('tests/phase4/proposal.browser.mjs')
    node('tests/phase4/upstream.browser.mjs')
    node('tests/phase4/motion-compare.browser.mjs')
    if(env.UI_MANAGER_PUBLIC_CHECK!=='1')node('tests/phase2/evaluation.mjs')
    else console.log('[INTERNAL ONLY] Reference token replay requires a pinned offline tokenizer.')
    npm('test:pack')
  },
}
const selection=process.argv.slice(2)
assert(existsSync(cli),'Run npm run phase3:check')
for(const item of selection)assert(Object.hasOwn(jobs,item),'Unknown gate: '+item)
for(const [name,work] of Object.entries(jobs)){
  if(selection.length&&!selection.includes(name))continue
  console.log('[RUN]',name)
  try{work();console.log('[PASS]',name)}
  catch(error){console.error('[FAIL]',name,error.message);process.exitCode=1}
}
