import {verifyBytes} from '../quality/payload.mjs'
import assert from 'node:assert/strict'
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto'
import {readdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {allowedVersions,confined,digest,native,put,run,tree,versionPattern} from './inputs.mjs'
import {assertProductPath,cargoArgs,projectSkill} from './stage.mjs'

import {officialBundle} from './tauri.mjs'

function verifyPe(bytes,machine){
  assert.equal(bytes.readUInt16LE(0),0x5a4d)
  const offset=bytes.readUInt32LE(60)
  assert.equal(bytes.readUInt32LE(offset),0x4550)
  assert.equal(bytes.readUInt16LE(offset+4),machine)
  assert.equal(bytes.readUInt16LE(offset+24),machine===0x8664?0x20b:0x10b)
  assert.equal(bytes.readUInt16LE(offset+24+68),2)
}

// One ephemeral Ed25519 key pair for this artifact only. Neither the private
// material nor this public key is ever linked into the application.
function fixture(dir,bytes,version) {
  const {privateKey,publicKey}=generateKeyPairSync('ed25519')
  const header=Buffer.concat([Buffer.from('Ed'),randomBytes(8)])
  const raw=publicKey.export({format:'der',type:'spki'}).subarray(-32)
  const b64=data=>Buffer.from(data).toString('base64')
  const pub=b64('untrusted comment: offline test only\n'+b64(Buffer.concat([header,raw]))+'\n')
  const stamp='timestamp:'+Math.floor(Date.now()/1000)+'\tversion:'+version
  const signature=sign(null,bytes,privateKey)
  const global=sign(null,Buffer.concat([signature,Buffer.from(stamp)]),privateKey)
  const sig=b64('untrusted comment: offline test only\n'+b64(Buffer.concat([header,signature]))+'\ntrusted comment: '+stamp+'\n'+b64(global)+'\n')
  put(dir,'update-fixture/key.pub',pub)
  put(dir,'update-fixture/release.json',JSON.stringify({version,platforms:{'windows-x86_64':{
    url:'https://example.invalid/ui-manager-setup.exe',signature:sig}}},null,2)+'\n')
}

export function bundle({dir,app,env,manifest}){
  const version=JSON.parse(env.TAURI_CONFIG).version
  assert.equal(typeof version,'string','Invalid installer version')
  assert.match(version,versionPattern,'Invalid installer version: '+version)
  assert(allowedVersions().includes(version),'Unexpected installer version: '+version)
  const name='UI-Manager_'+version+'_x64-setup.exe'
  const files=tree(app)
  const expected={...manifest,'ui-manager-desktop.exe':digest(readFileSync(join(app,'ui-manager-desktop.exe')))}
  assert.deepEqual([...files].sort(),Object.keys(expected).sort())
  officialBundle({dir,app,env,manifest},name)
  verifyOfficial({dir,app,env,manifest})
}

export function verifyPayload(extracted,files){
  const allowed=new Set([...files,'uninstall.exe',...[
    'System.dll','modern-wizard.bmp','nsDialogs.dll','nsis_tauri_utils.dll','StartMenu.dll',
  ].map(name=>'$PLUGINSDIR/'+name)])
  const dirs=new Set()
  for(const name of allowed){
    assertProductPath(name)
    for(let n=name.indexOf('/');n!==-1;n=name.indexOf('/',n+1))dirs.add(name.slice(0,n))
  }
  function visit(prefix){
    for(const entry of readdirSync(join(extracted,prefix),{withFileTypes:true})){
      const name=prefix+entry.name
      assert(!entry.isSymbolicLink(),'Linked installer entry: '+name)
      if(entry.isDirectory()){
        assert(dirs.has(name),'Extra installer folder: '+name)
        visit(name+'/')
      }else assert(entry.isFile()&&allowed.delete(name),'Extra installer payload: '+name)
    }
  }
  visit('')
  assert.equal(allowed.size,0,'Missing installer entries: '+[...allowed].join(', '))
}

// NSIS packages include Tauri's own 3-byte bundle marker, not a byte-identical
// copy of the input Cargo executable. Permit only that documented difference.
export function verifyOfficial({dir,app,env,manifest}){
  const proof=JSON.parse(readFileSync(join(dir,'tauri-bundle.json')))
  const version=proof.release
  assert.equal(typeof version,'string','Invalid installer version')
  assert.match(version,versionPattern,'Invalid installer version: '+version)
  assert(allowedVersions().includes(version),'Unexpected installer version: '+version)
  const name='UI-Manager_'+version+'_x64-setup.exe'
  assert.equal(proof.version,'2.13.1')
  assert.equal(proof.rawOutput,'cargo/release/bundle/nsis/UI Manager_'+version+'_x64-setup.exe')
  const original=readFileSync(join(app,'ui-manager-desktop.exe'))
  const marker=Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK')
  const at=original.indexOf(marker)
  assert(at>=0 && at===original.lastIndexOf(marker))
  const patched=Buffer.from(original)
  patched.write('NSS',at+marker.length-3,'ascii')
  // The official CLI restores the input executable after bundling.
  assert(original.equals(readFileSync(join(dir,'cargo/release/ui-manager-desktop.exe'))),'Input host changed')
  const notice=readFileSync(join(dir,'resources/THIRD_PARTY_NSIS.txt'))
  assert(notice.includes('nsis_tauri_utils 0.6.1'))
  const expected={...manifest,'ui-manager-desktop.exe':digest(patched),'THIRD_PARTY_NSIS.txt':digest(notice)}
  const files=Object.keys(expected)
  put(dir,'payload.json',JSON.stringify(expected,null,2)+'\n')
  const bytes=readFileSync(join(dir,name))
  assert.equal(digest(bytes),proof.digest)
  assert(bytes.equals(readFileSync(join(dir,proof.rawOutput))))
  verifyPe(bytes,0x14c)
  const seven=join(process.env.ProgramFiles,'7-Zip/7z.exe')
  assert.match(run(seven,['l',name],{cwd:dir,env}),/SubType = NSIS-3 Unicode/)
  run(seven,['t',name],{cwd:dir,env})
  run(seven,['x','-oinspection',name],{cwd:dir,env})
  const extracted=join(dir,'inspection')
  verifyPayload(extracted,files)
  const host=readFileSync(join(extracted,'ui-manager-desktop.exe'))
  verifyPe(host,0x8664)
  // These are reviewed product documents, not the maintainer's private workflow.
  // Verify the actual extracted host, not just the inputs to the Rust compiler.
  const resources=confined(native,join(native,'resources/ui-manager'))
  const names=['SKILL.md','references/browser-verification.md']
  assert.deepEqual(tree(resources).sort(),names,'Unexpected project Skill resources')
  const skillResources={}
  for(const relative of names){
    const doc=readFileSync(confined(resources,join(resources,relative)))
    verifyBytes(doc,relative)
    assert(doc.length>0&&host.includes(doc),'Missing or changed project Skill: '+relative)
    skillResources[relative]=digest(doc)
  }
  const published=files.filter(file=>file.startsWith('resources/')).sort()
  assert.deepEqual(published,[...projectSkill].sort(),'Only the two public fallback documents are permitted')
  for(const relative of names){
    const filename='resources/ui-manager/'+relative
    const file=readFileSync(confined(extracted,join(extracted,filename)))
    assert.equal(digest(file),skillResources[relative],'Fallback document differs from host: '+relative)
  }
  // Every native icon frame must survive both resource compilers unchanged.
  const ico=readFileSync(confined(native,join(native,'icons/icon.ico')))
  const frames=ico.readUInt16LE(4)
  assert.equal(frames,11)
  for(let i=0;i<frames;i++){
    const entry=6+i*16, start=ico.readUInt32LE(entry+12), length=ico.readUInt32LE(entry+8)
    assert(length&&start+length<=ico.length)
    const png=ico.subarray(start,start+length)
    assert(host.includes(png)&&bytes.includes(png),'Missing Windows icon frame: '+(ico[entry]||256))
  }
  console.log('Verified native and installer icon frames:',frames,'public Skill documents:',published.length)
  verifyPe(readFileSync(join(extracted,'uninstall.exe')),0x14c)
  const plugin=join(extracted,'$PLUGINSDIR/nsis_tauri_utils.dll')
  assert.equal(digest(readFileSync(plugin)),'fc918620b9b0cf5166bf2d341e961c60a10b27161f668225e6bff41e5371a8b9')
  for(const file of files){
    const payload=readFileSync(confined(extracted,join(extracted,file)))
    assert.equal(digest(payload),expected[file],file)
    verifyBytes(payload,file)
  }
  fixture(dir,bytes,version)
  const json=run('cargo',['test','--quiet','--release','--no-run','--message-format=json',...cargoArgs],{env})
  const test=json.trim().split('\n').map(line=>JSON.parse(line)).find(item=>item.profile?.test && item.executable)
  put(dir,'offline-updater-test.exe',readFileSync(confined(env.CARGO_TARGET_DIR,test.executable)))
  const log=run(join(dir,'offline-updater-test.exe'),['--ignored','--exact','updater_tests::installer_signature'],{cwd:dir,env})
  assert.match(log,/1 passed/)
  const evidence={name,version,size:bytes.length,sha256:digest(bytes),payloadCount:files.length,skillResources,
    architecture:'x86_64',installer:'Tauri CLI 2.13.1 / NSIS 3.13 Unicode x86 stub',authenticode:false,
    checks:{archive:true,extractedDigests:true,exactPayload:true,projectFixtures:false,offlineSignature:'ephemeral test key',installed:null,opened:null,updated:null,rolledBack:null,uninstalled:null}}
  put(dir,'verification.json',JSON.stringify(evidence,null,2)+'\n')
  console.log(evidence)
}
