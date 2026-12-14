import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,rmSync,writeFileSync,unlinkSync,mkdirSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {generateKeyPairSync,sign,verify} from 'node:crypto'
import {build,executable} from './build.mjs'
import {consumers} from './consumer.mjs'
import {assertExactInputs} from '../quality/knowledge.mjs'
import {root,tree,output,run,confined,candidate,write,read,raw,sha,packageFile} from './release.mjs'

function fixture(tmp){
  const keys=generateKeyPairSync('ed25519')
  const pub=keys.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
  const local=join(output,'local')
  const manifest=read(join(local,'manifest.json'))
  const pubFile=join(local,'manifest-public.pem')
  if(existsSync(pubFile)){
    assert(verify(null,raw(join(local,'manifest.json')),raw(pubFile),raw(join(local,'manifest.sig'))))
  }
  for(const entry of manifest.artifacts){
    const bytes=raw(join(local,entry.file))
    assert.equal(bytes.length,entry.bytes)
    assert.equal(sha(bytes),entry.sha256)
  }
  const portable=join(output,'portable')
  const inputs=manifest.files.map(spec=>{
    const data=raw(confined(portable,join(portable,spec.path)))
    assert.equal(sha(data),spec.sha256)
    return [spec.path,data]
  })
  assertExactInputs(inputs,tree())
  const exe=join(tmp,'engine/ui-manager.exe')
  const bytes=executable(pub)
  write(exe,bytes)
  for(const path of ['packages/target-vue3/package.json']){
    write(join(dirname(exe),path),raw(join(portable,path)))
  }
  for(const [path,data] of inputs.filter(([key])=>key.startsWith('registry/')))write(join(dirname(exe),path),data)
  const artifacts={cli:['ui-manager.exe',bytes]}
  for(const [kind,file] of Object.entries(packageFile))artifacts[kind]=[file,raw(join(local,file))]
  const home=join(tmp,'state')
  const env={UI_MANAGER_HOME:home}
  write(join(home,'.local-release-test'),pub)
  const version=(name,version,items=inputs,alter)=>{
    const path=join(tmp,name)
    candidate(path,keys,items,artifacts,version,alter)
    return path
  }
  const cli=(args,fail=false)=>JSON.parse(run(exe,['update',...args,'--json'],tmp,env,fail))

  // Existing locally signed installations may be verified only while moving
  // forward. No retired archive is created. The gallery uses inert markers;
  // the two-source iteration is checked against its exact reviewed bytes.
  const gallery=[
    ...inputs.filter(([name])=>name.includes('/icons/licenses/')||name==='THIRD_PARTY_NOTICES.md'),
    ['registry/core/shared/tokens/typography.json',Buffer.from('{}')],
    ['registry/core/shared/decisions/retired.decision.json',Buffer.from('{}')],
    ['gallery/index.html',Buffer.from('test-marker')]
  ]
  const baseline='packages/design-knowledge/catalog.json'
  const extended='packages/design-knowledge/extended.json'
  const pair=[
    ...inputs.filter(([name])=>!name.includes('/extensions/')&&name!==extended),
    [baseline,raw(join(root,baseline))]
  ]
  assert.equal(pair.length,14)
  const migrate=source=>{
    for(const [mode,old,path] of [['legacy',gallery,'gallery/index.html'],['pair',pair,baseline]]){
      const previousHome=join(tmp,mode+'-state'),oldRoot=join(previousHome,'releases/0.1.0')
      const previous=Buffer.from(JSON.stringify({...manifest,version:'0.1.0',artifacts:[],
        expandedBytes:old.reduce((n,[,bytes])=>n+bytes.length,0),
        files:old.map(([path,data])=>({path,bytes:data.length,sha256:sha(data)}))}))
      for(const [path,data] of old)write(join(oldRoot,path),data)
      write(join(oldRoot,'manifest.json'),previous)
      write(join(oldRoot,'manifest.sig'),sign(null,previous,keys.privateKey))
      write(join(previousHome,'.local-release-test'),pub)
      const pointer=join(previousHome,'current.json')
      write(pointer,JSON.stringify({current:'0.1.0',previous:null,localCandidate:true}))
      const upgrade=(args,negative=false)=>JSON.parse(run(exe,['update',...args,'--json'],tmp,{UI_MANAGER_HOME:previousHome},negative))
      const marker=join(oldRoot,path),original=raw(marker),tampered=Buffer.from(original)
      tampered[0]^=1
      writeFileSync(marker,tampered)
      assert.match(upgrade(['--offline',source],true).message,/digest|mismatch|content/i)
      assert.equal(read(pointer).current,'0.1.0')
      writeFileSync(marker,original)
      assert.equal(upgrade(['--offline',source]).current,'0.1.1')
      assert.deepEqual(raw(marker),original)
      const current=join(previousHome,'releases/0.1.1')
      assert(!existsSync(join(current,'gallery'))&&!existsSync(join(current,baseline)))
      assert.deepEqual(raw(join(current,extended)),raw(join(root,extended)))
      assert.match(upgrade(['--rollback'],true).message,/release path|notice|inventory|asset/i)
      assert.equal(read(pointer).current,'0.1.1')
    }
  }
  return {version,cli,home,inputs,env,exe,migrate}
}
function testUpdates(tmp){
  const {version,cli,home,inputs,env,exe,migrate}=fixture(tmp)
  const base=version('offline','0.1.0')
  const newer=inputs
  const mirror=version('mirror','0.1.1',newer)
  migrate(mirror)
  const current=()=>read(join(home,'current.json')).current
  const user=join(home,'user-registry','private-note.txt')
  write(user,'untouched')
  const first=cli(['--offline',base])
  assert.equal(first.current,'0.1.0')
  const project=join(tmp,'pinned')
  mkdirSync(project)
  function invoke(dir,...args){return JSON.parse(run(exe,[...args,'--json'],dir,env))}
  invoke(project,'new','--target','html')
  const lock=join(project,'.ui-manager/lock.json')
  assert.equal(read(lock).release,'0.1.0')
  invoke(project,'build')
  const oldLock=sha(raw(lock))
  const fail=(args,reason)=>{
    const before=sha(raw(join(home,'current.json')))
    const err=cli(args,true)
    assert.match(err.message,reason)
    assert.equal(sha(raw(join(home,'current.json'))),before)
  }
  fail(['--offline',join(tmp,'not-downloaded')],/./)
  const altered=version('tampered','0.1.1')
  const file=join(altered,'manifest.json')
  writeFileSync(file,Buffer.concat([raw(file),Buffer.from(' ')]))
  fail(['--mirror',altered],/signature/)
  const badDigest=version('digest','0.1.1',inputs,m=>{m.artifacts[0].sha256='0'.repeat(64)})
  fail(['--offline',badDigest],/digest/)
  const invalid=version('incompatible','1.0.0')
  fail(['--offline',invalid],/Incompatible/)
  const beta=version('channel','0.1.2',inputs,m=>{m.channel='beta'})
  fail(['--offline',beta],/channel/)
  const noLicense=version('missing-notice','0.1.1',inputs.filter(([name])=>name!=='THIRD_PARTY_NOTICES.md'))
  fail(['--offline',noLicense],/notice/)
  const noAttribution=version('missing-license','0.1.1',inputs.filter(([name])=>!name.endsWith('/modern-web-guidance.txt')))
  fail(['--offline',noAttribution],/notice|license|inventory|asset/i)
  const noUpstream=version('missing-upstream-notice','0.1.1',inputs.filter(([name])=>!name.endsWith('/pixelfx/UPSTREAM-NOTICE.txt')))
  fail(['--offline',noUpstream],/notice|license|inventory|asset/i)
  const wrongPath=version('wrong-member','0.1.1',inputs,m=>{m.files[0].path='user-registry/not-authorized.json'})
  fail(['--offline',wrongPath],/release path/)
  for(const [fixture,path] of [['deprecated-ui','gallery/index.html'],['deprecated-card','registry/core/shared/decisions/retired.decision.json'],['internal','packages/design-knowledge/evidence.json'],
    ['raw-receipts','packages/design-knowledge/extended-evidence.json'],['build-source','packages/design-knowledge/catalog.json'],
    ['extension-manifest','packages/design-knowledge/extensions/pixelfx/manifest.json']]){
    const rejected=version(fixture,'0.1.1',inputs,m=>{m.files[0].path=path})
    fail(['--offline',rejected],/release path/)
  }
  const oversize=join(home,'trial-space')
  write(oversize,Buffer.alloc(25*1024*1024))
  fail(['--mirror',mirror],/budget/)
  unlinkSync(oversize)
  const badIndex=version('index','0.1.1',inputs.map(([key,data])=>[key,key.endsWith('engine.json')?Buffer.from('{}'):data]))
  fail(['--offline',badIndex],/./)
  assert.deepEqual(raw(user),Buffer.from('untouched'))
  assert.equal(cli(['--offline',mirror,'--stage']).activated,false)
  assert.equal(current(),'0.1.0')
  const switched=cli(['--mirror',mirror])
  assert.equal(switched.current,'0.1.1')
  const fresh=join(tmp,'fresh')
  mkdirSync(fresh)
  invoke(fresh,'new','--target','html')
  assert.equal(read(join(fresh,'.ui-manager/lock.json')).release,'0.1.1')
  assert.deepEqual(invoke(project,'build').changed,[])
  assert.equal(sha(raw(lock)),oldLock)
  assert(switched.elapsedMs<2000,'Local activation exceeded the 2s budget')
  assert.equal(cli(['--rollback']).current,'0.1.0')
  assert.equal(cli(['--offline',beta,'--channel','beta']).current,'0.1.2')
  assert.equal(cli(['--rollback']).current,'0.1.0')
  const installed=join(home,'cli/ui-manager.exe')
  assert.equal(cli(['--cli','--offline',base]).backup,false)
  const oldHash=sha(raw(installed))
  fail(['--cli','--offline',mirror],/self-check/)
  assert.equal(oldHash,sha(raw(installed)))
  assert.equal(cli(['--cli','--offline',base]).backup,true)
  assert.equal(cli(['--cli','--rollback']).restored,true)
  assert.equal(sha(raw(installed)),oldHash)
  assert.deepEqual(raw(user),Buffer.from('untouched'))
  console.log(JSON.stringify({offlineMs:first.elapsedMs,mirrorMs:switched.elapsedMs,rollback:true,cliRestore:true,
    legacyReadOnlyMigration:true,pinnedOfflineRebuild:true,admission:'channel + signature + hash + version + license + paths + space + index',interruptedBeforeActivation:true}))
}

if(!existsSync(join(output,'local/manifest.json')))await build()
const tmp=mkdtempSync(join(output,'admission-'))
try{testUpdates(tmp)}finally{rmSync(confined(output,tmp),{recursive:true,force:true,maxRetries:3})}
consumers()
