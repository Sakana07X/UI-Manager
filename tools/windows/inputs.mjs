import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs'
import {dirname,isAbsolute,join,relative,resolve} from 'node:path'

export const root=realpathSync(resolve(import.meta.dirname,'../..'))
export const target=join(root,'target')
export const native=join(root,'apps/desktop/src-tauri')
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
export const versionPattern=/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
export function previousVersion(version){
  assert.equal(typeof version,'string','Invalid version: '+version)
  assert.match(version,versionPattern,'Invalid version: '+version)
  const [major,minor,patch]=version.split('.').map(Number)
  assert([major,minor,patch].every(part=>Number.isSafeInteger(part)&&part<=4294967295),'Invalid version: '+version)
  assert(major||minor||patch,'Invalid version: '+version)
  if(patch>0)return major+'.'+minor+'.'+(patch-1)
  if(minor>0)return major+'.'+(minor-1)+'.9'
  return (major-1)+'.9.9'
}
// Read lazily so isolated test checkouts can supply their own config.
export function currentVersion(base=root){
  const config=JSON.parse(readFileSync(join(base,'apps/desktop/src-tauri/tauri.conf.json'),'utf8'))
  assert.equal(typeof config.version,'string','Invalid release version in tauri.conf.json')
  assert.match(config.version,versionPattern,'Invalid release version in tauri.conf.json')
  return config.version
}
export function allowedVersions(version=currentVersion()){
  return [version,previousVersion(version)]
}
export const nodeVersion='24.20.0'
export const nodeHash='5c976096e04e5c2c1f091938926234cc9fbebfe9787ddd149351b3b0ecc707b5'
const licenseHash='5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace'
const nsisHash='ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8'

export function confined(folder,path) {
  const rel=relative(folder,path)
  assert(!rel.startsWith('..') && !isAbsolute(rel) && !rel.includes(':'),'Outside build directory')
  let walk=folder
  for(const part of ['',...rel.split(/[\\/]/)]) {
    walk=join(walk,part)
    const info=lstatSync(walk,{throwIfNoEntry:false})
    if(info) assert(!info.isSymbolicLink() && realpathSync.native(walk).toLowerCase()===walk.toLowerCase(),'Linked input')
  }
  return path
}
export function put(folder,name,content){
  const path=confined(folder,join(folder,name))
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,content,{flag:'wx'})
}
export function tree(folder,relative='') {
  const dir=confined(folder,join(folder,relative))
  return readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en')).flatMap(entry=>{
    assert(!entry.isSymbolicLink() && !/[:"\r\n]/.test(entry.name) && (!entry.name.includes('$') || /^protocol\.\$\.(?:js|d\.ts)$/.test(entry.name)),'Unsupported package entry')
    const path=relative ? relative+'/'+entry.name : entry.name
    return entry.isDirectory()?tree(folder,path):[path]
  })
}
export function run(exe,args,options={}){
  return execFileSync(exe,args,{encoding:'utf8',cwd:root,maxBuffer:64*1024*1024,
    stdio:['ignore','pipe','inherit'],...options,windowsHide:true})
}
const powershell=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
function ps(script,env={}) {
  return run(powershell,['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';"+script],{env:{...process.env,PSModulePath:[join(dirname(powershell),'Modules'),join(process.env.ProgramFiles,'WindowsPowerShell/Modules')].join(';'),...env}}).trim()
}
export function cached(file,url,expected) {
  const path=confined(root,join(target,'windows-cache',file))
  if(!existsSync(path)) {
    const bytes=run('curl.exe',['--fail','--location','--proto','=https','--proto-redir','=https','--max-time','120','-sS',url],{encoding:'buffer'})
    assert.equal(digest(bytes),expected,'Unexpected official download')
    put(target,'windows-cache/'+file,bytes)
  }
  assert.equal(digest(readFileSync(path)),expected,'Unexpected cached input')
  return path
}

export function runtime() {
  assert.equal(process.versions.node,nodeVersion,'Use the pinned Node.js release for Windows packaging')
  // https://nodejs.org/dist/v24.20.0/SHASUMS256.txt — win-x64/node.exe
  const node=readFileSync(process.execPath)
  assert.equal(digest(node),nodeHash,'Build requires official Node 24.20.0 Windows x64')
  const result=ps("$sig=Get-AuthenticodeSignature -LiteralPath $env:UIM_SIGNED_NODE; $sig.Status.ToString(); $sig.SignerCertificate.Subject",{UIM_SIGNED_NODE:process.execPath})
  assert.match(result,/^Valid\s+CN=OpenJS Foundation,/)
  const license=cached('node-v24.20.0-LICENSE','https://raw.githubusercontent.com/nodejs/node/v24.20.0/LICENSE',licenseHash)
  return {node,license:readFileSync(license)}
}
