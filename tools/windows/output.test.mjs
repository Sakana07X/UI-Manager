import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {confined,digest,root,target} from './inputs.mjs'

// Import the real output code in an isolated fake checkout. Test bytes are
// inert and no test writes to the real installer directory.
test('single-output Windows build lifecycle',{skip:process.platform!=='win32'},async()=>{
  const base=confined(root,join(target,'desktop-native/work'))
  mkdirSync(base,{recursive:true})
  const temp=mkdtempSync(join(base,'check-'))
  try{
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
    const folder=join(temp,'tools/windows')
    mkdirSync(folder,{recursive:true})
    for(const file of ['inputs.mjs','output.mjs'])copyFileSync(join(import.meta.dirname,file),join(folder,file))
    const url=pathToFileURL(join(folder,'output.mjs')).href
    const {withStage,publishVerified}=await import(url)
    const work=join(temp,'target/desktop-native/work')
    const prefix=join(work,'windows-stage-')
    const name=version=>'UI-Manager_'+version+'_x64-setup.exe'
    const file=join(temp,'target/windows',name('0.1.0'))
    function verified(dir,body,version='0.1.0',hash=digest(body)){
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
    await assert.rejects(withStage('installer',dir=>verified(dir,'tampered','0.1.0','bad')),/changed after verification/)
    assert.equal(readFileSync(file,'utf8'),'original')
    assert(!existsSync(prefix+'installer'))
    await withStage('installer',dir=>verified(dir,'replacement'))
    await withStage('installer',dir=>verified(dir,'fixture','0.0.9'))
    assert.deepEqual(readdirSync(join(temp,'target/windows')).sort(),[name('0.0.9'),name('0.1.0')])
    assert.equal(readFileSync(file,'utf8'),'replacement')
    const receipt=join(work,name('0.1.0')+'.json')
    renameSync(receipt,receipt+'.pending')
    await withStage('installer',dir=>verified(dir,'replacement'))
    assert(existsSync(receipt)&&!existsSync(receipt+'.pending'))
    writeFileSync(file,'user')
    await assert.rejects(withStage('installer',dir=>verified(dir,'other')),/not a known build/)
    assert.equal(readFileSync(file,'utf8'),'user')
    await withStage('dev',dir=>writeFileSync(join(dir,'app.txt'),'preview'))
    await withStage('dev',dir=>writeFileSync(join(dir,'app.txt'),'new preview'))
    writeFileSync(join(prefix+'dev','app.txt'),'customized')
    await assert.rejects(withStage('dev',()=>{}),/Modified preview/)
    assert.equal(readFileSync(join(prefix+'dev','app.txt'),'utf8'),'customized')
    execFileSync(process.execPath,['--input-type=module','-e',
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
