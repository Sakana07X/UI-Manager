import assert from 'node:assert/strict'
import {existsSync,realpathSync,lstatSync,readdirSync,mkdirSync,renameSync,mkdtempSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {verifyInstalledRegistry,output,root,packageFile,confined,read,raw,sha,npm,write} from './release.mjs'

export function installed(dir,id){
  const path=join(dir,'node_modules',id)
  assert(!lstatSync(path).isSymbolicLink()&&realpathSync(path).startsWith(realpathSync(dir)+sep),'Workspace link: '+id)
  return path
}
function verifyTree(dir){
  const lock=read(join(dir,'package-lock.json'))
  for(const [path,data] of Object.entries(lock.packages)){
    if(!path||!existsSync(join(dir,path)))continue
    assert(!data.link)
    const pkg=confined(dir,join(dir,path,'package.json'))
    assert(realpathSync(pkg).startsWith(realpathSync(dir)+sep))
    const resolver=createRequire(pkg)
    for(const id of Object.keys(read(pkg).dependencies??{})){
      const choices=resolver.resolve.paths(id)
      if(!choices)continue
      const choice=choices.map(base=>join(base,id,'package.json')).find(file=>existsSync(file))
      assert(choice&&realpathSync(choice).startsWith(realpathSync(dir)+sep),'Non-local dependency: '+id)
    }
  }
}
export function install(dir,full,native=false){
  const pkgFile=join(dir,'package.json')
  const pkg=existsSync(pkgFile)?read(pkgFile):{private:true,type:'module'}
  const fixture=full?{'@ui-manager/components':'file:../'+packageFile.components,
    'vue':'3.5.45','vue-router':'4.6.5',...(native?{}:{'vite':'8.3.8','@vitejs/plugin-vue':'6.0.11'})}:{}
  pkg.devDependencies={...pkg.devDependencies,'@ui-manager/target-vue3':'file:../'+packageFile.vue3,
    'vue-tsc':'3.3.14','typescript':'6.0.3','postcss':'8.5.33','saxes':'6.0.0',...fixture}
  const base=dirname(dir)
  const release=join(output,'local')
  const manifest=read(join(release,'manifest.json'))
  for(const file of Object.values(packageFile)){
    const source=raw(join(release,file))
    assert.equal(sha(source),manifest.artifacts.find(spec=>spec.file===file).sha256)
    if(!existsSync(join(base,file)))write(join(base,file),source)
    else assert.deepEqual(raw(join(base,file)),source)
  }
  writeFileSync(confined(output,pkgFile),JSON.stringify(pkg,null,2)+'\n')
  npm(['install','--include=dev','--no-bin-links','--install-links=true','--prefer-offline'],dir,{NODE_ENV:'development'})
  verifyTree(dir)
  const compiler=installed(dir,'@ui-manager/target-vue3')
  verifyInstalledRegistry(compiler)
  assert(existsSync(join(compiler,'dist/cli.js')))
  if(full)for(const id of ['vue','@ui-manager/components',...(native?[]:['vite','@vitejs/plugin-vue'])])installed(dir,id)
  return compiler
}
export function addNotices(dir){
  const sources=[
    ['saxes','6.0.0','tools/packager/licenses/saxes-6.0.0.txt','0fac2374380621b22e6b50451057721a9c52935b02d16d106a9f04897f061d0e'],
    ['@vue/devtools-api','6.6.4','tools/packager/licenses/vue-devtools-api-6.6.4.txt','050bbca6960784db52ff387271bf2ecc5cbed7cf8581b415d528a6ecb6585015'],
  ]
  for(const [id,version,source,digest] of sources){
    const path=installed(dir,id)
    assert.equal(read(join(path,'package.json')).version,version)
    const bytes=raw(confined(root,resolve(root,source)))
    assert.equal(sha(bytes),digest)
    const file=confined(dir,join(path,'LICENSE'))
    if(existsSync(file))assert.deepEqual(raw(file),bytes)
    else write(file,bytes)
  }
  const index=join(dir,'THIRD_PARTY_RUNTIME.txt')
  if(existsSync(index)){
    const lines=raw(index).toString('utf8').split('\n')
    writeFileSync(confined(dir,index),lines.map(line=>sources.some(([id])=>line.startsWith(id+'\t'))?
      line.replace('see package metadata','LICENSE'):line).join('\n'))
  }
}
// The compiler needs vite/client for import.meta and SVG imports, not the
// development server, the bundler or its native platform binding. Preserve
// the complete declaration closure for the locked client and its license.
function clientTypes(dir){
  const source=installed(root,'vite')
  const {version,license}=read(join(source,'package.json'))
  assert.equal(version,'8.3.8')
  assert.equal(license,'MIT')
  const files=["client.d.ts","types/importMeta.d.ts","types/importGlob.d.ts","types/hot.d.ts","types/customEvent.d.ts","types/hmrPayload.d.ts","LICENSE.md"]
  const entries=files.map(file=>[file,raw(confined(source,join(source,file)))])
  assert.equal(sha(Buffer.concat(entries.map(([,data])=>data))),
    '9808467ceaf2d2ec45b52d6b60e941c51577591d7a3535b111aa5de75344a7f5','Unexpected Vite client typings')
  const dest=join(dir,'node_modules/vite')
  assert(!existsSync(dest),'Native runtime unexpectedly installed a development bundler')
  for(const [file,data] of entries)write(join(dest,file),data)
  write(join(dest,'package.json'),JSON.stringify({name:'vite',version,license,type:'module',
    private:true,exports:{'./client':{types:'./client.d.ts'},'./types/*':{types:'./types/*'}}},null,2)+'\n')
  return ['vite (client types only)',version,license,'LICENSE.md'].join('\t')
}
export function runtime(){
  const stage=mkdtempSync(join(output,'runtime-stage-'))
  const dir=join(stage,'runtime')
  mkdirSync(dir)
  install(dir,true,true)
  addNotices(dir)
  const modules=join(dir,'node_modules')
  const licenses=[clientTypes(dir)]
  for(const name of ['@vitejs/plugin-vue','@rolldown','rolldown','vite/dist','vite/bin']){
    assert(!existsSync(join(modules,name)),'Bundler dependency leaked into native runtime: '+name)
  }
  const lock=read(join(dir,'package-lock.json'))
  for(const name of Object.keys(lock.packages)){
    const path=join(dir,name)
    if(!name || !existsSync(path))continue
    const pkg=read(join(path,'package.json'))
    const file=readdirSync(path).find(item=>/^(?:license|licence|copying|third_party_notices)(?:\.[a-z]+)?$/i.test(item))
    licenses.push([pkg.name,pkg.version,pkg.license??'internal',file??'see package metadata'].join('\t'))
  }
  write(join(dir,'THIRD_PARTY_RUNTIME.txt'),licenses.sort().join('\n')+'\n')
  assert(existsSync(join(modules,'@ui-manager/target-vue3/dist/cli.js')))
  const active=join(output,'runtime')
  if(existsSync(active)){
    assert(existsSync(confined(output,join(active,'THIRD_PARTY_RUNTIME.txt'))))
    renameSync(active,join(stage,'previous-runtime'))
  }
  renameSync(dir,active)
  console.log('Runtime dependencies '+licenses.length+'; local paths only')
  return active
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))runtime()
