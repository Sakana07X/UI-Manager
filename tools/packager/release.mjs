import assert from 'node:assert/strict'
import {assertExactInputs,checkEngine,designInputs,engine} from '../quality/knowledge.mjs'
import {proofs,verifyBytes} from '../quality/payload.mjs'
import {createHash,sign,verify} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {lstatSync,mkdirSync,readFileSync,readdirSync,writeFileSync,realpathSync} from 'node:fs'
import {dirname,join,resolve,relative,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {currentVersion,parseVersion} from '../windows/inputs.mjs'

export const root=realpathSync(fileURLToPath(new URL('../../',import.meta.url)))
if(process.argv.includes('--phase4'))process.env.UI_MANAGER_CANDIDATE='phase4'
const mode=process.argv.find(arg=>arg.startsWith('--desktop-stage='))?.slice('--desktop-stage='.length)
if(mode!==undefined)assert(/^windows-stage-(installer|dev|test)$/.test(mode)&&process.argv.includes('--phase4'))
export const output=mode?join(root,'target/desktop-native/work',mode,'companion'):
  join(root,'target/packages',process.env.UI_MANAGER_CANDIDATE==='phase4'?'phase4':'')
export const sha=data=>createHash('sha256').update(data).digest('hex')
export const raw=file=>readFileSync(file)
export const read=file=>JSON.parse(raw(file))
export const releaseVersion=currentVersion()
function packageName(folder,prefix){
  const {version}=read(confined(root,join(root,'packages',folder,'package.json')))
  parseVersion(version)
  assert.equal(version,releaseVersion,'Release version mismatch: '+folder)
  return prefix+version+'.tgz'
}
export const packageFile={
  vue3:packageName('target-vue3','ui-manager-target-vue3-'),
  components:packageName('ui-components','ui-manager-components-')
}
export function confined(base,path){
  assert(!relative(base,path).startsWith('..')&&resolve(path).startsWith(base+sep),'Expected a scoped child')
  let dir=base
  for(const part of relative(base,path).split(sep)){
    dir=join(dir,part)
    const stat=lstatSync(dir,{throwIfNoEntry:false})
    if(stat)assert(!stat.isSymbolicLink(),'Linked input or output')
  }
  return path
}
export function write(file,data){
  confined(root,file)
  mkdirSync(dirname(file),{recursive:true})
  writeFileSync(file,data,{flag:'wx'})
}
export function files(base,pattern){
  return readdirSync(base,{recursive:true,withFileTypes:true}).flatMap(d=>{
    if(d.isSymbolicLink())throw Error('Unexpected link in assets')
    if(!d.isFile())return []
    const key=relative(base,join(d.parentPath,d.name)).split(sep).join('/')
    assert(pattern.test(key),'Unexpected package member: '+key)
    return [key]
  }).sort()
}
export function run(exe,args,cwd=root,extra={},failure=false){
  const env={...process.env}
  const cache=Object.entries(env).find(([key])=>key.toLowerCase()==='npm_config_cache')?.[1]
  for(const key of Object.keys(env))if(/^npm_config_/i.test(key))delete env[key]
  if(cache)env.npm_config_cache=resolve(cache)
  for(const key of ['NODE_PATH','NODE_OPTIONS','UI_MANAGER_REGISTRY','UI_MANAGER_ASSET_VERSION','UI_MANAGER_HOME',
    'UIM_LOCAL_TEST_PUBLIC'])delete env[key]
  const result=spawnSync(exe,args,{cwd,env:{...env,...extra},encoding:'utf8',timeout:240000,windowsHide:true,maxBuffer:4_000_000})
  if(result.error)throw result.error
  if((result.status===0)===failure){
    const text=result.stderr+'\n'+result.stdout
    const details=text.length>2500?text.slice(0,1250)+'\n...\n'+text.slice(-1250):text
    throw Error('Unexpected status '+result.status+': '+args.slice(0,3).join(' ')+'\n'+details)
  }
  return (failure?result.stderr:result.stdout).trim()
}
export function npm(args,cwd=root,env={}){
  const cli=join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')
  return run(process.execPath,[cli,'--offline','--no-update-notifier','--no-audit','--no-fund','--ignore-scripts',
    '--workspaces=false',...args],cwd,env)
}
export function tree(){
  const base=confined(root,join(root,'registry/core/shared'))
  proofs()
  const icons=['lucide','ph','heroicons','tabler']
  const names=['runtime/engine.json',...icons.flatMap(id=>['icons/'+id+'.index.json','icons/licenses/'+id+'.txt'])].sort()
  const found=files(base,/^[a-z0-9./-]+$/)
  assert.deepEqual(found.filter(p=>p!=='icons/demo.json'),names,'Unexpected runtime resource; refuse stale content')
  const inputs=names.map(path=>['registry/core/shared/'+path,raw(join(base,path))])
  inputs.push(...designInputs(),['THIRD_PARTY_NOTICES.md',raw(confined(root,join(root,'THIRD_PARTY_NOTICES.md')))])
  for(const [path,data] of inputs){
    verifyBytes(data,path)
    if(path===engine)checkEngine(data)
    if(path.endsWith('.index.json')){
      const asset=JSON.parse(data)
      assert(asset.kind==='icon'&&!asset.private&&asset.source.verification==='verified',path)
      assert(data.length<=30720,path)
    }
  }
  return inputs
}

export function verifyInstalledRegistry(compiler){
  const path=confined(root,join(compiler,'registry'))
  const actual=files(path,/^[\w./-]+$/).map(name=>['registry/'+name,raw(join(path,name))])
  assertExactInputs(actual,tree().filter(([name])=>name.startsWith('registry/')))
}

function header(path,size){
  const h=Buffer.alloc(512)
  function octal(at,length,value){
    const oct=value.toString(8).padStart(length-1,'0')
    assert(oct.length<length)
    h.write(oct,at,'ascii')
  }
  assert(Buffer.byteLength(path)<100)
  h.write(path,0,'ascii')
  octal(100,8,0o644);octal(108,8,0);octal(116,8,0);octal(124,12,size);octal(136,12,0)
  h.fill(32,148,156)
  h[156]=48
  h.write('ustar',257,'ascii')
  h.write('00',263,'ascii')
  octal(148,7,h.reduce((a,b)=>a+b,0))
  h[154]=0
  return h
}
export function tar(inputs){
  const blocks=inputs.flatMap(([key,bytes])=>[header(key,bytes.length),bytes,Buffer.alloc((512-bytes.length%512)%512)])
  return gzipSync(Buffer.concat([...blocks,Buffer.alloc(1024)]),{level:9})
}

export function candidate(dir,keypair,inputs,artifacts,version=releaseVersion,alter=()=>{}){
  const data={core:['registry-core-'+version+'.tar.gz',tar(inputs)],...artifacts}
  const manifest={schemaVersion:1,version,channel:'stable',compatibility:{minimum:'0.1.0',maximumExclusive:'0.2.0'},
    artifacts:Object.entries(data).map(([kind,[file,bytes]])=>({kind,file,bytes:bytes.length,sha256:sha(bytes)})),
    expandedBytes:inputs.reduce((sum,[,bytes])=>sum+bytes.length,0),
    files:inputs.map(([path,bytes])=>({path,bytes:bytes.length,sha256:sha(bytes)}))}
  alter(manifest)
  const bytes=Buffer.from(JSON.stringify(manifest,null,2)+'\n')
  const sig=sign(null,bytes,keypair.privateKey)
  assert(verify(null,bytes,keypair.publicKey,sig))
  write(join(dir,'manifest.json'),bytes)
  write(join(dir,'manifest.sig'),sig)
  for(const [name,body] of Object.values(data))write(join(dir,name),body)
  return manifest
}
