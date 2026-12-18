import {verifyBytes,verifyPublicInputs} from '../quality/payload.mjs'
import assert from 'node:assert/strict'
import {rustNotices} from './rust.mjs'
import {runtime} from './install.mjs'
import {generateKeyPairSync} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,renameSync,rmSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {checkEmbeddedDesign} from '../quality/knowledge.mjs'
import {root,output,tree,raw,read,write,files,sha,npm,run,confined,candidate,packageFile,releaseVersion} from './release.mjs'

const helpers=['tools/adapters/doctor.mjs','schemas/validate.mjs','schemas/asset.schema.json',
  ...['cli','private','convert','io','svg','tokens'].map(name=>'tools/sync/'+name+'.mjs'),
  'packages/target-vue3/vite.production.ts']

export function executable(pub){
  const target=confined(root,join(root,pub?'target/packager-signed':'target/packager-cargo'))
  const flags='--remap-path-prefix='+root+'=workspace --remap-path-prefix='+process.env.USERPROFILE+'=local'
  const env={CARGO_TARGET_DIR:target,RUSTFLAGS:flags}
  if(pub)env.UIM_LOCAL_TEST_PUBLIC=pub
  const bins=pub?['--bin','ui-manager']:['-p','ui-manager-mcp','--bins']
  run('cargo',['build','--offline','--locked','--release','-p','ui-manager-cli',...bins],root,env)
  const exe=join(target,'release/ui-manager.exe')
  assert.equal(run(exe,['--version']),'ui-manager '+releaseVersion)
  const bytes=raw(exe)
  assert(!bytes.includes(Buffer.from(root))&&!bytes.includes(Buffer.from(process.env.USERPROFILE)),'Absolute build path embedded')
  return bytes
}
function pack(base,kind,inputs){
  const vue=kind==='vue3'
  const from=join(root,'packages',vue?'target-vue3':'ui-components')
  const source=confined(root,join(from,vue?'dist':'src'))
  const stage=join(base,kind)
  const allowed=vue?/^(?:assets|ast|binding-plan|cli|files|icons|index|layout|model|plugin|preview|scan)(?:\.js|\.d\.ts)$/:
    /^(?:motion\/)?[A-Za-z0-9-]+\.(?:vue|ts|css)$/
  const expected=new Map()
  function add(path,bytes){write(join(stage,path),bytes);expected.set(path,Buffer.byteLength(bytes))}
  for(const name of files(source,allowed))add((vue?'dist/':'src/')+name,raw(join(source,name)))
  const pkg=read(join(from,'package.json'))
  delete pkg.scripts
  delete pkg.devDependencies
  pkg.files=['THIRD_PARTY_NOTICES.md',...pkg.files]
  add('THIRD_PARTY_NOTICES.md',raw(join(root,'THIRD_PARTY_NOTICES.md')))
  if(vue){
    pkg.files.push('registry')
    for(const [name,value] of inputs.filter(([path])=>path.startsWith('registry/')))add(name,value)
  }
  add('package.json',JSON.stringify(pkg,null,2)+'\n')
  const [report]=JSON.parse(npm(['pack','--json','--pack-destination',base],stage))
  assert.equal(report.filename,packageFile[kind])
  assert.deepEqual(report.files.map(f=>f.path).sort(),[...expected.keys()].sort())
  for(const f of report.files)assert.equal(f.size,expected.get(f.path),f.path)
  const bytes=raw(join(base,report.filename))
  assert.equal(bytes.length,report.size)
  return [report.filename,bytes]
}
function publish(parent,name){
  const dest=confined(root,join(output,name))
  const from=join(parent,name)
  if(!existsSync(dest)){renameSync(from,dest);return}
  const marker=join(dest,name==='portable'?'ui-manager.exe':'manifest.sig')
  assert(existsSync(confined(root,marker)),'Refuse to replace unrecognized package output')
  const old=mkdtempSync(join(output,'previous-'))
  renameSync(dest,join(old,name))
  try{renameSync(from,dest)}catch(error){renameSync(join(old,name),dest);throw error}
}
function portableBinaries(portable,signed,inputs,pub){
  const clean=executable()
  const mcp=raw(confined(root,join(root,'target/packager-cargo/release/ui-manager-mcp.exe')))
  checkEmbeddedDesign(signed,inputs)
  for(const content of [clean,mcp]){
    checkEmbeddedDesign(content,inputs)
    verifyBytes(content,'release executable')
    assert.equal(content.subarray(0,2).toString('ascii'),'MZ')
    for(const text of [pub,root,process.env.USERPROFILE])assert(!content.includes(Buffer.from(text)),'Nonportable executable')
  }
  write(join(portable,'ui-manager-mcp.exe'),mcp)
  write(join(portable,'THIRD_PARTY_RUST.txt'),rustNotices())
  write(join(portable,'ui-manager.exe'),clean)
  return {clean,mcp}
}
export async function build(){
  verifyPublicInputs()
  mkdirSync(confined(root,output),{recursive:true})
  const tmp=mkdtempSync(join(output,'build-'))
  const keys=generateKeyPairSync('ed25519')
  const pub=keys.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
  try{
    run(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'-p','packages/target-vue3/tsconfig.json'])
    const inputs=tree()
    const vue3=pack(tmp,'vue3',inputs)
    const components=pack(tmp,'components',inputs)
    const cli=['ui-manager.exe',executable(pub)]
    const artifacts={cli,vue3,components}
    const release=join(tmp,'local')
    const manifest=candidate(release,keys,inputs,artifacts)
    write(join(release,'manifest-public.pem'),keys.publicKey.export({type:'spki',format:'pem'}))
    write(join(release,'manifest.pub'),pub)
    const home=join(tmp,'trial')
    write(join(home,'.local-release-test'),pub)
    const result=JSON.parse(run(join(release,'ui-manager.exe'),['update','--offline',release,'--json'],tmp,{UI_MANAGER_HOME:home}))
    assert.equal(result.current,manifest.version)
    const portable=join(tmp,'portable')
    for(const [path] of inputs)write(join(portable,path),raw(join(home,'releases',result.current,path)))
    for(const path of helpers)write(join(portable,path),raw(confined(root,join(root,path))))
    const {name,version}=read(join(root,'packages/target-vue3/package.json'))
    write(join(portable,'packages/target-vue3/package.json'),JSON.stringify({name,version})+'\n')
    const {clean,mcp}=portableBinaries(portable,cli[1],inputs,pub)
    publish(tmp,'local')
    publish(tmp,'portable')
    if(process.env.UI_MANAGER_CANDIDATE==='phase4')runtime()
    console.log(JSON.stringify({version:manifest.version,files:manifest.files.length,
      expanded:manifest.expandedBytes,activationMs:result.elapsedMs,portableSha256:sha(clean),mcpSha256:sha(mcp),artifacts:manifest.artifacts}))
    return {keys,pub,inputs,artifacts,manifest}
  }finally{rmSync(confined(output,tmp),{force:true,recursive:true})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await build()
