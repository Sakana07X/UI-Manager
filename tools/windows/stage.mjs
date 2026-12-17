import {audit,manifest as sourceFiles} from '../quality/files.mjs'
import {assertExactInputs,verifyRendererFiles} from '../quality/knowledge.mjs'
import {tree as approvedAssets,verifyInstalledRegistry} from '../packager/release.mjs'
import {verifyBytes,verifyPublicInputs} from '../quality/payload.mjs'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,readFileSync} from 'node:fs'
import {basename,join} from 'node:path'
import {rustNotices} from '../packager/rust.mjs'
import {confined,currentVersion,digest,native,nodeVersion,previousVersion,put,root,run,runtime,target,tree} from './inputs.mjs'

export const cargoArgs=['--offline','--locked','--manifest-path',join(native,'Cargo.toml')]
export function prepare(dir){
  // Fail before running tests or compiler passes with a different host runtime.
  assert.equal(process.versions.node,nodeVersion,'Use the pinned Node.js release for Windows packaging')
  const call=(...args)=>run(process.execPath,args,{stdio:'inherit'})
  call('tools/quality/component-notices.mjs')
  call('tools/windows/icon.cjs')
  call('node_modules/typescript/bin/tsc','-p','packages/target-vue3')
  call('packages/target-vue3/dist/cli.js','build','apps/desktop')
  call('packages/target-vue3/dist/cli.js','check','apps/desktop')
  call('node_modules/vue-tsc/bin/vue-tsc.js','--noEmit','--project','apps/desktop/tsconfig.json')
  call('node_modules/vite/bin/vite.js','build','--config','apps/desktop/vite.config.mjs')
  call('tools/packager/build.mjs','--phase4','--desktop-stage='+basename(dir))
}

export const projectSkill = ['SKILL.md','references/browser-verification.md']
  .map(file=>'resources/ui-manager/'+file)

export function assertProductPath(name){
  if(/^(?:resources|skills)\//i.test(name)||/(?:^|\/)(?:skills\/|SKILL\.md$|browser-verification\.md$)/i.test(name)){
    assert(projectSkill.includes(name),'Unexpected workflow document: '+name)
  }
  assert(!/(?:^|\/)(?:gallery\/|registry\/core\/shared\/(?:decisions|audits)\/|design-knowledge\/(?:(?:extended-)?evidence|catalog|extensions\/[^/]+\/manifest)\.json$)/i.test(name),'Retired or build-only path: '+name)
  assert(!/^(?:workspace|orders|orders-preview|tests|fixtures|gallery|packs)\//i.test(name)&&
    !/(?:^|\/)(?:packages\/target-vue3\/example\/|tools\/adapters\/lab\.mjs$|icons\/demo\.json$)/i.test(name)&&
    !name.startsWith('node_modules/@ui-manager/target-vue3/runtime/'),'Unexpected test content: '+name)
}

// These upstream prebuilt native addons are immutable inputs pinned by
// package-lock.json. Their binaries may embed the user profile path of the
// upstream CI runner that built them (for example the runneradmin profile on
// GitHub Actions), so only these exact paths skip the user profile check. Every
// staged file, including these addons, is still checked against the workspace root.
const upstreamPrebuiltAddons=new Set([
  'node_modules/lightningcss-win32-x64-msvc/lightningcss.win32-x64-msvc.node',
  'node_modules/@rolldown/binding-win32-x64-msvc/rolldown-binding.win32-x64-msvc.node',
])

export function assertPortableContent(name,data,workspaceRoot,userProfile){
  const bytes=Buffer.from(data)
  const variants=secret=>{
    const slash=secret.replaceAll('\\','/')
    const back=slash.replaceAll('/','\\')
    return [slash,back,back.replaceAll('\\','\\\\')]
  }
  const contains=secret=>variants(secret).some(path=>bytes.includes(Buffer.from(path)))
  assert(!workspaceRoot||!contains(workspaceRoot),'Non-portable content: '+name)
  if(!upstreamPrebuiltAddons.has(name))assert(!userProfile||!contains(userProfile),'Non-portable content: '+name)
}

// Short ID of the reviewed public inputs, not a signature or an installer digest.
// Neither build artifacts nor the generated ID are among the inputs.
function sourceId(){
  audit({files:sourceFiles})
  const files=sourceFiles.map(name=>[name,digest(readFileSync(confined(root,join(root,name))))])
  return digest(JSON.stringify(files)).slice(0,12).toUpperCase()
}

export function stage(dir,early=false,prepared=false,testOnly=false){
  assert.equal(process.arch,'x64')
  assert.equal(process.platform,'win32')
  const packageRoot=confined(root,prepared?join(target,'packages/phase4'):join(dir,'companion'))
  const desktop=confined(root,join(root,'apps/desktop'))
  const {node,license}=runtime()
  const app=join(dir,'app')
  mkdirSync(app)
  const manifest={}
  function add(name,data) {
    assert(!Object.hasOwn(manifest,name))
    const bytes=Buffer.from(data)
    assertPortableContent(name,bytes,root,process.env.USERPROFILE)
    put(app,name,bytes)
    manifest[name]=digest(bytes)
  }
  function copy(src,prefix='',filter=()=>true){
    confined(root,src)
    for(const name of tree(src).filter(filter))add(prefix+name,readFileSync(join(src,name)))
  }
  const environment={...process.env, CARGO_TARGET_DIR:confined(root,join(target,'desktop-native')),
    CARGO_BUILD_JOBS:'4',CARGO_NET_OFFLINE:'true',
    CARGO_ENCODED_RUSTFLAGS:['--remap-path-prefix='+root+'=workspace','--remap-path-prefix='+process.env.USERPROFILE+'=local'].join('\x1f'),
    UIM_SOURCE_ID:sourceId(),UIM_NATIVE_MANIFEST:join(dir,'runtime.json'),TEMP:dir,TMP:dir}
  for(const key of ['RUSTFLAGS','UIM_LOCAL_TEST_PUBLIC','NODE_OPTIONS','NODE_PATH','UI_MANAGER_HOME'])delete environment[key]
  const release=currentVersion()
  environment.TAURI_CONFIG=JSON.stringify({version:early?previousVersion(release):release})
  // Only these two public, reviewed documents are readable without a client
  // integration. Never copy the maintainer workflow or a directory wholesale.
  for(const name of projectSkill){
    const bytes=readFileSync(confined(native,join(native,name)))
    verifyBytes(bytes,name)
    add(name,bytes)
  }
  add('bin/node.exe',node)
  add('bin/LICENSE-Node.txt',license)
  add('bin/node-v'+nodeVersion+'.sha256',digest(node)+'  node.exe\n')
  add('THIRD_PARTY_RUST.txt',rustNotices(environment,join(native,'Cargo.toml')))
  const portable=join(packageRoot,'portable')
  const inputs=approvedAssets()
  const releaseNames=tree(portable).filter(name=>/^(?:gallery|packs|registry|packages\/design-knowledge)\//i.test(name)||name==='THIRD_PARTY_NOTICES.md')
  assertExactInputs(releaseNames.map(name=>[name,readFileSync(join(portable,name))]),inputs)
  for(const [name,bytes] of inputs)add(name,bytes)
  copy(portable,'',name=>/^(?:ui-manager(?:-mcp)?\.exe$|tools\/(?:adapters\/doctor|sync\/[\w-]+)\.mjs$|packages\/target-vue3\/(?:package\.json|vite\.production\.ts)$|schemas\/(?:validate\.mjs|asset\.schema\.json)$)/.test(name))
  verifyInstalledRegistry(join(packageRoot,'runtime/node_modules/@ui-manager/target-vue3'))
  copy(join(packageRoot,'runtime','node_modules'),'node_modules/',name=>name!=='.package-lock.json')
  add('THIRD_PARTY_RUNTIME.txt',readFileSync(join(packageRoot,'runtime/THIRD_PARTY_RUNTIME.txt')))
  // The native harness receives an isolated seed. A developer preview and
  // both installer versions use the same product-only payload.
  if(testOnly){
    assert.equal(basename(dir),'windows-stage-test')
    for(const file of ['.ui-manager.json','.ui-manager/lock.json','.ui-manager/generated.json','tsconfig.json','index.html']){
      add('workspace/'+file,readFileSync(confined(root,join(desktop,file))))
    }
    copy(join(desktop,'src'),'workspace/src/',file=>/\.(?:vue|ts|mjs|css|svg|json)$/.test(file)||file==='assets/ui-manager-logo.png')
  }
  for(const name of Object.keys(manifest)){
    if(testOnly&&name.startsWith('workspace/'))continue
    assertProductPath(name)
  }
  for(const name of ['node_modules/vue/LICENSE','node_modules/vue-router/LICENSE','node_modules/@ui-manager/target-vue3/dist/cli.js',
    'node_modules/@ui-manager/target-vue3/dist/binding-plan.js',
    'node_modules/vue-tsc/bin/vue-tsc.js','registry/core/shared/icons/licenses/lucide.txt','registry/core/shared/icons/licenses/tabler.txt','ui-manager.exe','ui-manager-mcp.exe','tools/adapters/doctor.mjs','THIRD_PARTY_NOTICES.md']) {
    assert(manifest[name],'Missing runtime file: '+name)
  }
  assert(existsSync(join(desktop,'dist/index.html')))
  verifyPublicInputs()
  const frontend=join(desktop,'dist')
  for(const file of tree(frontend))verifyBytes(readFileSync(join(frontend,file)),file)
  verifyRendererFiles(tree(frontend).map(file=>[file,readFileSync(join(frontend,file))]))
  const sources=Object.fromEntries(tree(frontend).map(file=>[file,digest(readFileSync(join(frontend,file)))]))
  const fingerprint=digest(JSON.stringify(sources,null,2)+'\n')
  if(process.env.UI_MANAGER_APPROVED_FRONTEND_SHA256){
    assert.equal(fingerprint,process.env.UI_MANAGER_APPROVED_FRONTEND_SHA256.toLowerCase(),
      'Desktop output differs from the reviewed frontend')
    console.log('Approved frontend manifest:',fingerprint)
  }
  put(dir,'frontend.json',JSON.stringify(sources,null,2)+'\n')
  put(dir,'runtime.json',JSON.stringify(manifest,null,2)+'\n')
  return {dir,app,manifest,env:environment}
}

export function buildHost(staged){
  run('cargo',['build','--quiet','--release',...cargoArgs],{env:staged.env,stdio:'inherit'})
  const frontend=join(root,'apps/desktop/dist')
  assert.deepEqual(Object.fromEntries(tree(frontend).map(file=>[file,digest(readFileSync(join(frontend,file)))])),
    JSON.parse(readFileSync(join(staged.dir,'frontend.json'))),'Frontend changed during bundling')
  const bytes=readFileSync(join(staged.env.CARGO_TARGET_DIR,'release/ui-manager-desktop.exe'))
  for (const name of [root,process.env.USERPROFILE])assert(!bytes.includes(Buffer.from(name)),'Local path in host')
  assert.equal(staged.env.UIM_SOURCE_ID,sourceId(),'Public inputs changed while building')
  assert(bytes.includes(Buffer.from(staged.env.UIM_SOURCE_ID)),'Desktop source ID missing')
  put(staged.app,'ui-manager-desktop.exe',bytes)
}

export function runTests(staged){
  const env=staged.env
  const build=run('cargo',['test','--quiet','--release','--no-run','--message-format=json',...cargoArgs],{env})
  const test=build.trim().split('\n').map(line=>JSON.parse(line)).find(item=>item.profile?.test && item.executable)
  assert(test?.executable)
  const path=join(staged.app,'native-tests.exe')
  put(staged.app,'native-tests.exe',readFileSync(confined(env.CARGO_TARGET_DIR,test.executable)))
  run(path,['--include-ignored','--skip','installer_signature','--skip','project::preview::tests::live','--test-threads=1'],{cwd:staged.app,env,stdio:'inherit'})
}
