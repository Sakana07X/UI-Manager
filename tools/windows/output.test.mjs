import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {allowedVersions,confined,currentVersion,digest,previousVersion,root,target} from './inputs.mjs'
import {assertPortableContent} from './stage.mjs'

const windowsPath=(...parts)=>parts.join('\\')
const profile=windowsPath('C:','Users','runneradmin')
const workspace=windowsPath('X:','workspace','ui-manager')
const pathForms=secret=>[secret,secret.replaceAll('\\','/'),secret.replaceAll('\\','\\\\')]
const upstreamAddons=[
  'node_modules/lightningcss-win32-x64-msvc/lightningcss.win32-x64-msvc.node',
  'node_modules/@rolldown/binding-win32-x64-msvc/rolldown-binding.win32-x64-msvc.node',
]
const localNames=['ui-manager.exe','ui-manager-mcp.exe','bin/node.exe','node_modules/pkg/index.js',
  'THIRD_PARTY_RUNTIME.txt','node_modules/a/b/c.node','foo.node','node_modules/@scope/pkg/nested/index.node',
  'node_modules/../fake.node','node_modules/pkg/nested\\fake.node','node_modules/a/\u0001.node',
  'node_modules/@ui-manager/target-vue3/local.node']

test('previous version is derived from the release version',()=>{
  assert.equal(previousVersion('0.1.0'),'0.0.9')
  assert.equal(previousVersion('0.1.1'),'0.1.0')
  assert.equal(previousVersion('1.0.0'),'0.9.9')
  assert.equal(previousVersion('0.2.0'),'0.1.9')
  assert.equal(previousVersion('10.20.30'),'10.20.29')
  assert.equal(previousVersion('0.0.1'),'0.0.0')
  assert.equal(previousVersion('0.1.10'),'0.1.9')
  for(const version of ['0.1.0','0.1.1','1.0.0','0.2.0','2.3.4','0.0.1','0.1.10']){
    const previous=previousVersion(version)
    assert.match(previous,/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/)
    assert(previous.localeCompare(version,'en',{numeric:true})<0,version+' > '+previous)
    assert.deepEqual(allowedVersions(version),[version,previous])
  }
  assert.deepEqual(allowedVersions('4294967295.0.0'),['4294967295.0.0','4294967294.9.9'])
  for(const invalid of ['0.0.0','1.0','v1.0.0','1.0.0.0','','a.b.c','01.0.0','00.1.0','0.01.0','4294967296.0.0','0.0.9007199254740996','9007199254740993.0.0',undefined,null,120]){
    assert.throws(()=>previousVersion(invalid),/Invalid version/)
  }
  assert.match(currentVersion(),/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/)
  const parent=confined(root,target)
  mkdirSync(parent,{recursive:true})
  const base=mkdtempSync(join(parent,'version-check-'))
  try{
    const config=join(base,'apps/desktop/src-tauri/tauri.conf.json')
    mkdirSync(join(base,'apps/desktop/src-tauri'),{recursive:true})
    for(const invalid of ['4294967296.0.0','0.4294967296.0','0.0.4294967296','01.0.0','0.0.0']){
      writeFileSync(config,JSON.stringify({version:invalid}))
      assert.throws(()=>currentVersion(base),/Invalid version/,invalid)
    }
    writeFileSync(config,JSON.stringify({version:'4294967295.0.0'}))
    assert.equal(currentVersion(base),'4294967295.0.0')
  }finally{rmSync(confined(root,base),{recursive:true,maxRetries:3})}
})

test('only upstream prebuilt native addons skip the user profile check',()=>{
  for(const name of upstreamAddons){
    const bytes=Buffer.from(profile+windowsPath('','.cargo','registry'))
    assert.doesNotThrow(()=>assertPortableContent(name,bytes,workspace,profile))
    for(const form of pathForms(workspace)){
      assert.throws(()=>assertPortableContent(name,Buffer.from(form),workspace,profile),/Non-portable content: /)
    }
    const slashWorkspace=workspace.replaceAll('\\','/')
    assert.throws(()=>assertPortableContent(name,Buffer.from(workspace),slashWorkspace,profile),/Non-portable content: /)
  }
})

test('profile paths are rejected in every other staged file',()=>{
  for(const name of localNames){
    for(const form of pathForms(profile)){
      assert.throws(()=>assertPortableContent(name,Buffer.from('before '+form+' after'),workspace,profile),/Non-portable content: /)
    }
  }
})

async function checkPayload(temp){
  const {verifyPayload}=await import('./installer.mjs')
  const payload=join(temp,'inspection')
  mkdirSync(join(payload,'$PLUGINSDIR'),{recursive:true})
  for(const extra of ['System.dll','modern-wizard.bmp','nsDialogs.dll','nsis_tauri_utils.dll','StartMenu.dll']){
    writeFileSync(join(payload,'$PLUGINSDIR',extra),'')
  }
  const accepted=['ui-manager.exe','ui-manager-mcp.exe']
  for(const file of ['uninstall.exe',...accepted])writeFileSync(join(payload,file),'')
  verifyPayload(payload,accepted)
  for(const name of ['workspace/.ui-manager.json','orders-preview/index.html','tools/adapters/lab.mjs','registry/core/shared/icons/demo.json']){
    assert.throws(()=>verifyPayload(payload,[...accepted,name]),/Unexpected test content/)
  }
  writeFileSync(join(payload,'unspecified.txt'),'')
  assert.throws(()=>verifyPayload(payload,accepted),/Extra installer payload/)
}

function assertIntegrityCall(acl,count,file){
  assert.equal(acl.mock.callCount(),count)
  const [command,args,options]=acl.mock.calls[count-1].arguments
  assert.equal(command,'icacls')
  assert.deepEqual(args,[file,'/setintegritylevel','Medium'])
  assert(!options.shell)
}

async function checkPublication(t,temp,work,{withStage,publishVerified}){
  const acl=t.mock.method(childProcess,'execFileSync',()=>{})
  const name=version=>'UI-Manager_'+version+'_x64-setup.exe'
  const file=join(temp,'target/windows',name('0.1.1'))
  function verified(dir,body,version='0.1.1',hash=digest(body)){
    const report={name:name(version),size:body.length,sha256:hash,version,
      checks:{archive:true,extractedDigests:true,exactPayload:true,projectFixtures:false,offlineSignature:'ephemeral test key'}}
    writeFileSync(join(dir,report.name),body)
    writeFileSync(join(dir,'verification.json'),JSON.stringify(report))
    return publishVerified(dir)
  }
  await withStage('installer',async dir=>{
    await assert.rejects(withStage('test',()=>{}),/Another Windows build/)
    assert.equal(verified(dir,'original'),file)
  })
  assertIntegrityCall(acl,1,file)
  await assert.rejects(withStage('installer',dir=>verified(dir,'tampered','0.1.1','bad')),/changed after verification/)
  assert.equal(readFileSync(file,'utf8'),'original')
  assert.equal(acl.mock.callCount(),1)
  assert(!existsSync(join(work,'windows-stage-installer')))
  await withStage('installer',dir=>verified(dir,'replacement'))
  assertIntegrityCall(acl,2,file)
  await withStage('installer',dir=>verified(dir,'fixture','0.1.0'))
  assert.deepEqual(readdirSync(join(temp,'target/windows')).sort(),[name('0.1.0'),name('0.1.1')])
  assert.equal(readFileSync(file,'utf8'),'replacement')
  for(const rejected of ['0.0.9','0.1.2','1.0.0','0.1','v0.1.1']){
    await assert.rejects(withStage('installer',dir=>verified(dir,'rejected',rejected)),/Invalid installer version|Unexpected installer version/)
  }
  const receipt=join(work,name('0.1.1')+'.json')
  renameSync(receipt,receipt+'.pending')
  acl.mock.resetCalls()
  await withStage('installer',dir=>verified(dir,'replacement'))
  assert(existsSync(receipt)&&!existsSync(receipt+'.pending'))
  assertIntegrityCall(acl,1,file)
  await checkIntegrityFailures(t,acl,withStage,verified,file)
  writeFileSync(file,'user')
  await assert.rejects(withStage('installer',dir=>verified(dir,'other')),/not a known build/)
  assert.equal(readFileSync(file,'utf8'),'user')
  assert.equal(acl.mock.callCount(),0)
}

async function checkIntegrityFailures(t,acl,withStage,verified,file){
  const warn=t.mock.method(console,'warn',()=>{})
  for(const failure of [{code:'ENOENT'},{status:1}]){
    acl.mock.mockImplementationOnce(()=>{throw Object.assign(Error('Unavailable'),failure)})
    assert.equal(await withStage('installer',dir=>verified(dir,'replacement')),file)
    assert.equal(readFileSync(file,'utf8'),'replacement')
    assert.equal(warn.mock.callCount(),1)
    assert.match(warn.mock.calls[0].arguments[0],/icacls.*Medium/)
    warn.mock.resetCalls()
  }
  acl.mock.resetCalls()
}

// Import the real output code in an isolated fake checkout. Test bytes are
// inert and no test writes to the real installer directory.
test('single-output Windows build lifecycle',{skip:process.platform!=='win32'},async t=>{
  const base=confined(root,join(target,'desktop-native/work'))
  mkdirSync(base,{recursive:true})
  const temp=mkdtempSync(join(base,'check-'))
  try{
    await checkPayload(temp)
    const folder=join(temp,'tools/windows')
    mkdirSync(folder,{recursive:true})
    const configDir=join(temp,'apps/desktop/src-tauri')
    mkdirSync(configDir,{recursive:true})
    writeFileSync(join(configDir,'tauri.conf.json'),JSON.stringify({version:'0.1.1'}))
    for(const file of ['inputs.mjs','output.mjs'])copyFileSync(join(import.meta.dirname,file),join(folder,file))
    const url=pathToFileURL(join(folder,'output.mjs')).href
    const output=await import(url)
    const {withStage}=output
    const work=join(temp,'target/desktop-native/work')
    const prefix=join(work,'windows-stage-')
    await checkPublication(t,temp,work,output)
    t.mock.restoreAll()
    await withStage('dev',dir=>writeFileSync(join(dir,'app.txt'),'preview'))
    await withStage('dev',dir=>writeFileSync(join(dir,'app.txt'),'new preview'))
    writeFileSync(join(prefix+'dev','app.txt'),'customized')
    await assert.rejects(withStage('dev',()=>{}),/Modified preview/)
    assert.equal(readFileSync(join(prefix+'dev','app.txt'),'utf8'),'customized')
    childProcess.execFileSync(process.execPath,['--input-type=module','-e',
      'import {withStage} from '+JSON.stringify(url)+'; await withStage("test",()=>process.exit(0))'],{windowsHide:true})
    await withStage('test',dir=>assert.equal(dir,prefix+'test'))
    assert(existsSync(join(work,'interrupted'))&&!existsSync(prefix+'test'))
    mkdirSync(prefix+'test')
    writeFileSync(join(prefix+'test','unmanaged'),'keep')
    await assert.rejects(withStage('test',()=>{}))
    assert.equal(readFileSync(join(prefix+'test','unmanaged'),'utf8'),'keep')
    await assert.rejects(withStage('../wrong',()=>{}))
  }finally{
    rmSync(confined(base,temp),{recursive:true,maxRetries:3})
  }
})
