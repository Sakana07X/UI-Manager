// Official @tauri-apps/cli 2.13.1, repository commit
// e8a798648533627cda58889c09ec970a47e56dc8. No npm lifecycle scripts.
import assert from 'node:assert/strict'
import {createHash,verify} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,unlinkSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {cached,confined,digest,native,put,root,run,target,tree} from './inputs.mjs'

import {prepareWizard,verifyLanguagePolicy} from './wizard.mjs'

const version='2.13.1'
// https://registry.npmjs.org/-/npm/v1/keys — npm ECDSA P-256 signing key
const signingKey=Buffer.from('MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==','base64')
const packages=[
  ['cli','vWZwWKQonYVj82KWxLXXfY4v6wao53t+yFaDvwe+widsox7UJ2yJlzM/RKPFRyjNABkg9RTG6m7QprmZuyHk7g==',
    'MEUCIQCI1Dcr7i6/Iua6dZM1/wkPYLrxsl3IpJcePGHwyULYfQIgbJW0JyhyzBx+4bbV5QqqGxFrWl2X2yPiMTLCV9eb8Z4='],
  ['cli-win32-x64-msvc','FR5e6ti5NKQxoq8fZ3CIYHg+vXIToeLqoZrWmxFvL4RexfKSzdXvm/1ZBtjSYL6EEZoXqYGn/iLzxUT6CrHJFQ==',
    'MEYCIQCiKC2GVSEju5RcuqLPJpusFXnv9jXstXC8jrnBiINilQIhAMrcgY46TWkwFUp7YDSs7O57+2SQhq0N81SK4GKYC6qu'],
]
const system=join(process.env.SystemRoot,'System32')
export function officialCli(dir) {
  for(const [name,sha,sig] of packages) {
    const id='@tauri-apps/'+name
    const signed=id+'@'+version+':sha512-'+sha
    assert(verify('sha256',Buffer.from(signed),{key:signingKey,type:'spki',format:'der'},Buffer.from(sig,'base64')),'Invalid npm release signature')
    const file=name+'-'+version+'.tgz'
    const archive=confined(root,join(target,'windows-cache',file))
    if(!existsSync(archive)){
      const url='https://registry.npmjs.org/'+id+'/-/'+file
      const bytes=run(join(system,'curl.exe'),['--fail','--proto','=https','--max-time','120','-sS',url],{encoding:'buffer'})
      assert.equal(createHash('sha512').update(bytes).digest('base64'),sha)
      put(target,'windows-cache/'+file,bytes)
    }
    assert.equal(createHash('sha512').update(readFileSync(archive)).digest('base64'),sha)
    const folder=confined(target,join(dir,'builder/node_modules',id))
    assert(!existsSync(folder))
    mkdirSync(folder,{recursive:true})
    const tar=join(system,'tar.exe')
    const paths=run(tar,['-tf',archive]).trim().split(/\r?\n/)
    assert(paths.every(name=>name.startsWith('package/') && !name.includes('..') && !/[:\\]/.test(name)))
    run(tar,['-xf',archive,'--strip-components','1','-C',folder])
    const pkg=JSON.parse(readFileSync(join(folder,'package.json')))
    assert.equal(pkg.version,version)
    assert.equal(pkg.name,id)
  }
  return join(dir,'builder/node_modules/@tauri-apps/cli/tauri.js')
}
// Validate the generated official script, not just the input configuration.
function verifyWizard(built,installer){
  const script=join(built,'nsis/x64')
  const nsi=readFileSync(join(script,'installer.nsi'),'utf8')
  const language=verifyLanguagePolicy(built,nsi)
  assert.match(nsi,/!insertmacro MUI_PAGE_WELCOME\b/)
  assert.match(nsi,/!insertmacro MUI_UNPAGE_CONFIRM\b/)
  const icon=readFileSync(join(native,'icons/icon.ico'))
  for(const key of ['INSTALLERICON','UNINSTALLERICON']){
    const path=nsi.match(new RegExp('^!define '+key+' "([^"]+)"','m'))?.[1]
    assert(path,key)
    assert(readFileSync(confined(native,resolve(native,path))).equals(icon),key)
  }
  const count=icon.readUInt16LE(4)
  for(let i=0;i<count;i++){
    const entry=6+i*16
    const size=icon.readUInt32LE(entry+8)
    const offset=icon.readUInt32LE(entry+12)
    assert(size>0&&offset+size<=icon.length)
    assert(installer.includes(icon.subarray(offset,offset+size)),'Missing installer icon frame')
  }
  console.log('NSIS wizard verified: zh-CN/zh-SG, English fallback, no selector, install + uninstall, icon frames:',count)
  return {...language,iconSha256:digest(icon)}
}
export function officialBundle({dir,app,manifest,env},destination) {
  const cli=officialCli(dir)
  const release=JSON.parse(env.TAURI_CONFIG).version
  const scoped=join(dir,'cargo')
  const built=join(scoped,'release')
  const res=join(dir,'resources')
  mkdirSync(built,{recursive:true})
  mkdirSync(res)
  for(const [file,hash] of Object.entries(manifest)) {
    const bytes=readFileSync(confined(app,join(app,file)))
    assert.equal(digest(bytes),hash,file)
    put(res,file,bytes)
  }
  put(built,'ui-manager-desktop.exe',readFileSync(join(app,'ui-manager-desktop.exe')))
  // The tool archive and plugin checksums match tauri-bundler at the CLI tag.
  const nsis=cached('nsis-3.13.zip','https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip','ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8')
  const plugin=cached('nsis_tauri_utils-0.6.1.zip','https://github.com/tauri-apps/nsis-tauri-utils/releases/download/nsis_tauri_utils-v0.6.1/nsis_tauri_utils.zip','83aede92017ac290a7f2bd606b01950cab2c0e88093d5f2dc9d2ae83bd94db96')
  const cache=join(scoped,'.tauri')
  const pluginRoot=join(cache,'NSIS-plugins/nsis_tauri_utils-0.6.1')
  const seven=join(process.env.ProgramFiles,'7-Zip/7z.exe')
  run(seven,['x','-o'+cache,nsis])
  run(seven,['x','-o'+pluginRoot,plugin])
  assert.equal(digest(readFileSync(join(pluginRoot,'Plugins/x86-unicode/nsis_tauri_utils.dll'))),'fc918620b9b0cf5166bf2d341e961c60a10b27161f668225e6bff41e5371a8b9')
  put(res,'THIRD_PARTY_NSIS.txt',Buffer.concat([
    readFileSync(join(cache,'nsis-3.13/COPYING')),Buffer.from('\n\nnsis_tauri_utils 0.6.1\n'),readFileSync(join(pluginRoot,'LICENSE_MIT')),
  ]))
  // Derive only a language patch from the just-verified npm package. Feed
  // the official template option before rendering, never rebundle the exe.
  const windowsCli=confined(dir,join(dir,'builder/node_modules/@tauri-apps/cli-win32-x64-msvc/cli.win32-x64-msvc.node'))
  const {template,diff,original,patched}=prepareWizard(version,readFileSync(windowsCli))
  const transient=confined(dir,join(dir,'display-language.nsi'))
  put(dir,'display-language.diff',diff)
  const config={
    version:release,
    bundle:{active:true,targets:['nsis'],useLocalToolsDir:true,
      resources:{[res.replaceAll('\\','/')+'/']:''},
      windows:{webviewInstallMode:{type:'skip'},nsis:{template:transient}}}
  }
  put(dir,'bundle-config.json',JSON.stringify(config,null,2)+'\n')
  const context={...env,CARGO_TARGET_DIR:scoped,CI:'true'}
  for(const name of Object.keys(context)) {
    if(/^TAURI_|^NAPI_RS_|^NSISDIR$/i.test(name))delete context[name]
  }
  const options={cwd:native,env:context}
  assert.equal(run(process.execPath,[cli,'--version'],options).trim(),'tauri-cli '+version)
  const args=[cli,'bundle','--ci','--bundles','nsis','--config',join(dir,'bundle-config.json')]
  console.log('Official tauri-cli '+version+' bundle --ci --bundles nsis')
  put(dir,'display-language.nsi',template)
  try {run(process.execPath,args,{...options,stdio:'inherit'})}
  finally {
    assert.equal(digest(readFileSync(confined(dir,transient))),patched)
    unlinkSync(transient)
  }
  const produced=join(built,'bundle/nsis')
  const names=tree(produced).filter(file=>file.endsWith('-setup.exe'))
  assert.equal(names.length,1)
  const installer=readFileSync(confined(produced,join(produced,names[0])))
  const wizard=verifyWizard(built,installer)
  put(dir,destination,installer)
  const evidence={cli:'@tauri-apps/cli',version,platform:'win32-x64-msvc',
    release,source:'e8a798648533627cda58889c09ec970a47e56dc8',mode:'currentUser',
    webview2:'preinstalled',rawOutput:'cargo/release/bundle/nsis/'+names[0],
    wizard:{...wizard,original,patched},digest:digest(installer),signing:'not configured'}
  put(dir,'tauri-bundle.json',JSON.stringify(evidence,null,2)+'\n')
  return digest(readFileSync(join(res,'THIRD_PARTY_NSIS.txt')))
}
