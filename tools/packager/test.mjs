import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,rmSync,writeFileSync,unlinkSync,mkdirSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {generateKeyPairSync,sign,verify} from 'node:crypto'
import {build,executable} from './build.mjs'
import {consumers} from './consumer.mjs'
import {assertExactInputs} from '../quality/knowledge.mjs'
import {root,tree,output,run,confined,candidate,write,read,raw,sha,packageFile,releaseVersion} from './release.mjs'

const portable=join(output,'portable')

function verifiedInputs(local,manifest){
  const pubFile=join(local,'manifest-public.pem')
  if(existsSync(pubFile)){
    assert(verify(null,raw(join(local,'manifest.json')),raw(pubFile),raw(join(local,'manifest.sig'))))
  }
  for(const entry of manifest.artifacts){
    const bytes=raw(join(local,entry.file))
    assert.equal(bytes.length,entry.bytes)
    assert.equal(sha(bytes),entry.sha256)
  }
  const inputs=manifest.files.map(spec=>{
    const data=raw(confined(portable,join(portable,spec.path)))
    assert.equal(sha(data),spec.sha256)
    return [spec.path,data]
  })
  assert.equal(inputs.length,56)
  assertExactInputs(inputs,tree())
  return inputs
}

function fixture(tmp){
  const keys=generateKeyPairSync('ed25519')
  const pub=keys.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
  const local=join(output,'local')
  const manifest=read(join(local,'manifest.json'))
  const inputs=verifiedInputs(local,manifest)
  const exe=join(tmp,'engine/ui-manager.exe')
  const bytes=executable(pub)
  write(exe,bytes)
  for(const path of ['packages/target-vue3/package.json']){
    write(join(dirname(exe),path),raw(join(portable,path)))
  }
  for(const [path,data] of inputs.filter(([key])=>key.startsWith('registry/')))write(join(dirname(exe),path),data)
  const home=join(tmp,'state')
  const env={UI_MANAGER_HOME:home}
  write(join(home,'.local-release-test'),pub)
  const version=(name,version,items=inputs,alter)=>{
    const path=join(tmp,name)
    const artifacts={cli:['ui-manager.exe',bytes]}
    for(const [kind,file] of Object.entries(packageFile))
      artifacts[kind]=[file.replace(releaseVersion,version),raw(join(local,file))]
    candidate(path,keys,items,artifacts,version,alter)
    return path
  }
  const cli=(args,fail=false)=>JSON.parse(run(exe,['update',...args,'--json'],tmp,env,fail))
  const migrate=source=>migrateReleases({tmp,keys,pub,manifest,inputs,exe,source})
  const fail=(args,reason)=>{
    const before=sha(raw(join(home,'current.json')))
    const err=cli(args,true)
    assert.match(err.message,reason)
    assert.equal(sha(raw(join(home,'current.json'))),before)
  }
  return {version,cli,home,inputs,env,exe,migrate,fail}
}

function previousPair(inputs){
  const files=new Map(inputs)
  let notice=files.get('THIRD_PARTY_NOTICES.md').toString().replaceAll('\r\n','\n')
  const added=' The desktop also includes MIT adaptations of ten original UI Moments controls by 观默 (Guanmo) and twelve Uiverse Galaxy widgets. See the [widget notices](apps/desktop/src/components/upstream/widgets/NOTICES.txt) for each author, revision, source file and both licenses.'
  assert.ok(notice.includes(added))
  notice=notice.replace(added,'')
  for(const [path,data] of inputs){
    if(!path.endsWith('.index.json'))continue
    const index=JSON.parse(data)
    const names=Object.keys(index.icons)
    index.icons=Object.fromEntries(Object.entries(index.icons).slice(0,9))
    notice=notice.replace(names.join(', '),Object.keys(index.icons).join(', '))
    const changes=['Selected nine icons from icons.json and normalized path styling into set metadata.']
    if(index.prefix==='lucide'){
      changes.push('Expanded trash-2 from its trash parent; converted the search circle to equivalent path arcs.')
    }
    const source=index.provenance[1]
    notice=notice.replace(source.modifications.join(' '),changes.join(' '))
    source.modifications=changes
    files.set(path,Buffer.from(JSON.stringify(index,null,2)+'\n'))
  }
  const bytes=Buffer.from(notice)
  assert.equal(bytes.length,9350)
  assert.equal(sha(bytes),'be6f0f04214f139c4b00121e18367a41d22de490698cd90bc587c5476923a0e9')
  files.set('THIRD_PARTY_NOTICES.md',bytes)
  return [...files]
}

const engine='registry/core/shared/runtime/engine.json'
function staticEngine(inputs){
  const files=new Map(inputs)
  const runtime=JSON.parse(files.get(engine))
  assert.equal(runtime.version,'0.4.0')
  runtime.version='0.3.0'
  for(const scale of Object.values(runtime.motion.scales))scale.durationMs=0
  const bytes=Buffer.from(JSON.stringify(runtime,null,2)+'\n')
  assert.equal(sha(bytes),'1c3a9e24b33e79d7040a8fc98c57bd05c4338625e491098af694f86feca48526')
  files.set(engine,bytes)
  return [...files]
}

const baseline='packages/design-knowledge/catalog.json'
const extended='packages/design-knowledge/extended.json'
function oldCatalog(inputs){
  const files=new Map(inputs)
  const catalog=JSON.parse(files.get(extended))
  const retained=['meta-astryx-dashboard','uiverse-galaxy-face-switch','uiverse-galaxy-white-parrot']
  const sources=['meta-astryx','uiverse-galaxy','bilal-liquid-glass','glisse','pixelfx']
  for(const row of catalog.entries){
    if(sources.includes(row.sourceId)&&!retained.includes(row.id))row.appliesTo=[]
  }
  const bytes=Buffer.from(JSON.stringify(catalog,null,2)+'\n')
  assert.equal(sha(bytes),'43c29c399e1cc1e9fccddb3b51aeb6d46c0b2fd8eb8256c4ea824489dd5f8e86')
  files.set(extended,bytes)
  return [...files]
}
function previousEngine(inputs){
  return staticEngine(oldCatalog(inputs))
}
function migrationInputs(inputs){
  // Existing locally signed installations may be verified only while moving
  // forward. No retired archive is created. The gallery uses inert markers;
  // the two-source iteration is checked against its exact reviewed bytes.
  const gallery=[
    ...inputs.filter(([name])=>name.includes('/icons/licenses/')||name==='THIRD_PARTY_NOTICES.md'),
    ['registry/core/shared/tokens/typography.json',Buffer.from('{}')],
    ['registry/core/shared/decisions/retired.decision.json',Buffer.from('{}')],
    ['gallery/index.html',Buffer.from('test-marker')]
  ]
  const mixedPair=[
    ...inputs.filter(([name])=>!name.includes('/extensions/')&&name!==extended),
    [baseline,raw(join(root,baseline))]
  ]
  const pair=previousPair(staticEngine(mixedPair))
  assert.equal(pair.length,14)
  return [['legacy',gallery,'gallery/index.html'],['pair',pair,baseline],['mixedPair',mixedPair,baseline],
    ['mixedEngine',staticEngine(inputs),engine],['mixedCatalog',oldCatalog(inputs),extended],
    ['previousEngine',previousEngine(inputs),engine]]
}

function migrateReleases({tmp,keys,pub,manifest,inputs,exe,source}){
  for(const [mode,old,path] of migrationInputs(inputs)){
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
    if(mode.startsWith('mixed')){
      const before=raw(pointer)
      assert.match(upgrade(['--offline',source],true).message,/digest|notice|inventory|asset/i)
      assert.deepEqual(raw(pointer),before)
      continue
    }
    const marker=join(oldRoot,path),original=raw(marker),tampered=Buffer.from(original)
    tampered[0]^=1
    writeFileSync(marker,tampered)
    assert.match(upgrade(['--offline',source],true).message,/digest|mismatch|content/i)
    assert.equal(read(pointer).current,'0.1.0')
    writeFileSync(marker,original)
    assert.equal(upgrade(['--offline',source]).current,'0.1.1')
    assert.deepEqual(raw(marker),original)
    verifyCurrent(join(previousHome,'releases/0.1.1'))
    if(mode==='previousEngine'){
      assert.equal(upgrade(['--rollback']).current,'0.1.0')
      assert.equal(read(marker).version,'0.3.0')
      assert.equal(upgrade(['--rollback']).current,'0.1.1')
      continue
    }
    assert.match(upgrade(['--rollback'],true).message,/release path|notice|inventory|asset/i)
    assert.equal(read(pointer).current,'0.1.1')
  }
}
function verifyCurrent(current){
  assert(!existsSync(join(current,'gallery'))&&!existsSync(join(current,baseline)))
  assert.deepEqual(raw(join(current,extended)),raw(join(root,extended)))
  assert.equal(read(join(current,engine)).version,'0.4.0')
}
function rejectUpdates(tmp,version,fail,home,inputs,beta,mirror){
  fail(['--offline',join(tmp,'not-downloaded')],/./)
  const altered=version('tampered','0.1.1')
  const file=join(altered,'manifest.json')
  writeFileSync(file,Buffer.concat([raw(file),Buffer.from(' ')]))
  fail(['--mirror',altered],/signature/)
  const badDigest=version('digest','0.1.1',inputs,m=>{m.artifacts[0].sha256='0'.repeat(64)})
  fail(['--offline',badDigest],/digest/)
  const stale=version('stale-package','0.1.1',inputs,m=>{
    const pkg=m.artifacts.find(a=>a.kind==='vue3')
    pkg.file=pkg.file.replace(m.version,'0.1.0')
  })
  fail(['--offline',stale],/Invalid artifact metadata/)
  const invalid=version('incompatible','1.0.0')
  fail(['--offline',invalid],/Incompatible/)
  fail(['--offline',beta],/channel/)
  const noLicense=version('missing-notice','0.1.1',inputs.filter(([name])=>name!=='THIRD_PARTY_NOTICES.md'))
  fail(['--offline',noLicense],/notice/)
  const noAttribution=version('missing-license','0.1.1',inputs.filter(([name])=>!name.endsWith('/modern-web-guidance.txt')))
  fail(['--offline',noAttribution],/notice|license|inventory|asset/i)
  const noUpstream=version('missing-upstream-notice','0.1.1',inputs.filter(([name])=>!name.endsWith('/pixelfx/UPSTREAM-NOTICE.txt')))
  fail(['--offline',noUpstream],/notice|license|inventory|asset/i)
  rejectPaths(version,inputs,fail)
  const oversize=join(home,'trial-space')
  write(oversize,Buffer.alloc(25*1024*1024))
  fail(['--mirror',mirror],/budget/)
  unlinkSync(oversize)
  const badIndex=version('index','0.1.1',inputs.map(([key,data])=>[key,key.endsWith('engine.json')?Buffer.from('{}'):data]))
  fail(['--offline',badIndex],/./)
  for(const [name,files] of [['old-engine',previousEngine(inputs)],['mixed-engine',staticEngine(inputs)],['mixed-catalog',oldCatalog(inputs)]])
    fail(['--offline',version(name,'0.1.1',files)],/digest/)
}
function rejectPaths(version,inputs,fail){
  const wrongPath=version('wrong-member','0.1.1',inputs,m=>{m.files[0].path='user-registry/not-authorized.json'})
  fail(['--offline',wrongPath],/release path/)
  for(const [fixture,path] of [['deprecated-ui','gallery/index.html'],['deprecated-card','registry/core/shared/decisions/retired.decision.json'],['internal','packages/design-knowledge/evidence.json'],
    ['raw-receipts','packages/design-knowledge/extended-evidence.json'],['build-source','packages/design-knowledge/catalog.json'],
    ['extension-manifest','packages/design-knowledge/extensions/pixelfx/manifest.json']]){
    const rejected=version(fixture,'0.1.1',inputs,m=>{m.files[0].path=path})
    fail(['--offline',rejected],/release path/)
  }
}
function testUpdates(tmp){
  const {version,cli,home,inputs,env,exe,migrate,fail}=fixture(tmp)
  const base=version('offline','0.1.0')
  const mirror=version('mirror','0.1.1')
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
  const beta=version('channel','0.1.2',inputs,m=>{m.channel='beta'})
  rejectUpdates(tmp,version,fail,home,inputs,beta,mirror)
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
  verifyCliRestore(home,cli,fail,version,base,mirror)
  assert.deepEqual(raw(user),Buffer.from('untouched'))
  console.log(JSON.stringify({offlineMs:first.elapsedMs,mirrorMs:switched.elapsedMs,rollback:true,cliRestore:true,
    legacyReadOnlyMigration:true,pinnedOfflineRebuild:true,admission:'channel + signature + hash + version + license + paths + space + index',interruptedBeforeActivation:true}))
}
function verifyCliRestore(home,cli,fail,version,base,mirror){
  const current=version('cli-current',releaseVersion)
  const mismatch=releaseVersion==='0.1.1'?base:mirror
  const installed=join(home,'cli/ui-manager.exe')
  assert.equal(cli(['--cli','--offline',current]).backup,false)
  const oldHash=sha(raw(installed))
  fail(['--cli','--offline',mismatch],/self-check/)
  assert.equal(oldHash,sha(raw(installed)))
  assert.equal(cli(['--cli','--offline',current]).backup,true)
  assert.equal(cli(['--cli','--rollback']).restored,true)
  assert.equal(sha(raw(installed)),oldHash)
}

if(!existsSync(join(output,'local/manifest.json')))await build()
const tmp=mkdtempSync(join(output,'admission-'))
try{testUpdates(tmp)}finally{rmSync(confined(output,tmp),{recursive:true,force:true,maxRetries:3})}
consumers()
