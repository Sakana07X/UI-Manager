import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync,lstatSync,readFileSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'

export const root=realpathSync(resolve(import.meta.dirname,'../..'))
export const manifest=JSON.parse(readFileSync(join(root,'tools/quality/public-files.json')))
const withheld=['sources.yaml','sync-lock.json']
export const git=()=>execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{cwd:root,encoding:'utf8',windowsHide:true}).split('\0').filter(f=>f&&existsSync(join(root,f))).sort()
export function assertPublicFilePath(file){
  assert(/^[a-z0-9._/-]+$/i.test(file)&&!/(^|\/)(?:\.{1,2}|\.git|node_modules|\.env.*|\.codex|\.internal|user-registry|overrides|private|staging|benchmarks|skills|target|plan-v\d+|AGENTS\.md|sources\.yaml|sync-lock\.json)(?:\/|$)/i.test(file),'Excluded path: '+file)
  return file
}
export function audit({internal=false,files=git()}={}){
  const excluded=files.filter(file=>withheld.includes(file))
  if(!internal)assert(!excluded.length,'This is an engineering checkout. Use npm run check:checkout to test the public projection.')
  const proposed=files.filter(file=>!withheld.includes(file))
  const unknown=proposed.filter(f=>!manifest.includes(f))
  const missing=manifest.filter(f=>!proposed.includes(f))
  assert(!unknown.length&&!missing.length,'Review public manifest drift; unexpected: '+unknown.join(', ')+', missing: '+missing.join(', '))
  assert.equal(new Set(manifest.map(f=>f.toLowerCase())).size,manifest.length,'Case-colliding paths')
  for(const file of manifest){
    assertPublicFilePath(file)
    let path=root
    for(const part of file.split('/')){
      path=join(path,part)
      assert(!lstatSync(path).isSymbolicLink(),'Linked path: '+file)
    }
    assert(lstatSync(path).isFile()&&realpathSync(path)===path,'Not a regular public file: '+file)
    if(/\.(md|rs|ts|vue|mjs|json|toml|ya?ml)$/i.test(file)){
      const data=readFileSync(path,'utf8')
      assert(!data.includes(root)&&!data.includes(root.replaceAll('\\','/')),'Local checkout path: '+file)
      assert(!/-----BEGIN (?:OPENSSH |EC |RSA )?PRIVATE KEY-----/.test(data),'Private key: '+file)
    }
  }
  for(const file of ['README.md','README.zh-CN.md','CONTRIBUTING.md','CONTRIBUTING-AGENT.md']){
    for(const [,local] of readFileSync(join(root,file),'utf8').matchAll(/\]\((?:\.\/)?([^):?#\s]+)(?:#[^)]*)?\)/g)){
      assert(manifest.includes(local)||manifest.some(f=>f.startsWith(local.replace(/\/$/,'')+'/')),'Unpublished link: '+local)
    }
  }
  console.log('Public projection: '+manifest.length+' reviewed paths; withheld maintainer inputs: '+excluded.length)
}
