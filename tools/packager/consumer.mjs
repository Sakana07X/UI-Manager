import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,existsSync,realpathSync,rmSync} from 'node:fs'
import {join,dirname,resolve,sep,relative} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {root,output,run,write,confined,read,raw,sha,files} from './release.mjs'
import {install,installed} from './install.mjs'
import {assertExactInputs,design,designInputs,verifyRendererFiles} from '../quality/knowledge.mjs'
import {withBrowser} from '../quality/browser.mjs'
import {verifyExtensions} from '../../tests/phase3/gates.extensions.mjs'

function copy(from,to,items){
  for(const key of items)write(join(to,key),raw(confined(from,join(from,key))))
}
function exercise(dir,home,central){
  const execute=(cmd,parts)=>JSON.parse(run(central,[cmd,'--workspace-dir',dir,...parts,'--json'],dir,{UI_MANAGER_HOME:home}))
  const result=execute('build',[])
  assert.equal(result.build,'ok')
  const doctor=execute('doctor',[])
  assert.equal(doctor.mode,'read-only')
  assert.equal(doctor.clientDetection,'not-run')
  assert.equal(doctor.checks.cli,true,'Packaged sibling not recognized')
  assert.deepEqual(execute('build',[]).changed,[])
  assert.equal(execute('check',['--all']).status,'pass')
  const target=installed(dir,'@ui-manager/target-vue3')
  assert.equal(read(join(dir,'.ui-manager/lock.json')).target.version,read(join(target,'package.json')).version)
  const compiler=join(target,'dist/cli.js')
  assert.deepEqual(JSON.parse(run(process.execPath,[compiler,'check',dir],dir)).pending,[])
  return result
}

async function production(dir,approved){
  const from=async(id,path)=>import(pathToFileURL(join(installed(dir,id),path)).href)
  const vite=await from('vite','dist/node/index.js')
  const vue=await from('@vitejs/plugin-vue','dist/index.mjs')
  const siblings=new Set((approved??[]).filter(([name])=>name===design+'extended.json'||name.endsWith('/LICENSE.txt'))
    .map(([name])=>join(dir,'../..',name)))
  const assertLocal={
    name:'installed-only',
    moduleParsed(info){
      const path=info.id.split('?')[0]
      if(!/^[a-z]:\//i.test(path))return
      const actual=realpathSync(path)
      assert(actual.startsWith(realpathSync(dir)+sep)||siblings.has(actual),
        'Unexpected ancestor dependency '+path)
    },
  }
  const plugins=[vue.default(),assertLocal]
  if(approved){
    const pkg=await from('@ui-manager/target-vue3','dist/plugin.js')
    plugins.push(pkg.uiManager())
  }
  const result=await vite.build({root:dir,base:'./',configFile:false,plugins,logLevel:'error',build:{write:true}})
  assert(existsSync(join(dir,'dist/index.html')))
  const chunks=(Array.isArray(result)?result:[result]).flatMap(r=>r.output).filter(file=>file.type==='chunk')
  assert(chunks.some(chunk=>chunk.isEntry))
  assert(!chunks.some(chunk=>chunk.code.includes(root)||chunk.code.includes('@ui-manager/target-vue3')))
}

// Run the actual installed production chunks, with no development workspace,
// server or native bridge. A static host must not invent a selected project.
async function desktopFallback(dir){
  const dist=join(dir,'dist')
  const available=new Set(files(dist,/^[\w./-]+$/))
  const origin='http://127.0.0.1:4173'
  const requests=[]
  await withBrowser(async page=>{
    await page.setViewportSize({width:375,height:840})
    await page.route(origin+'/**',route=>{
      const request=route.request()
      const name=new URL(request.url()).pathname.slice(1)
      if(name.startsWith('__ui-manager/'))requests.push(name)
      if(request.method()!=='GET'||!available.has(name))return route.fallback()
      return route.fulfill({path:confined(dist,join(dist,name))})
    })
    await page.goto(origin+'/index.html#/connect')
    await page.locator('[data-project-state="empty"]').waitFor()
    const brand=page.locator('.workspace-bar .brand-mark img')
    await brand.waitFor()
    const icon=await brand.evaluate(async image=>{
      await image.decode()
      return {width:image.naturalWidth,height:image.naturalHeight,
        src:image.currentSrc,icon:document.querySelector('link[rel="icon"]')?.href}
    })
    assert.equal(icon.width,256)
    assert.equal(icon.height,256)
    assert.equal(icon.src,icon.icon)
    const file=confined(dist,join(dist,new URL(icon.src).pathname.slice(1)))
    assert.equal(sha(raw(file)),sha(raw(join(dir,'src/assets/ui-manager-logo.png'))))
    assert(await page.locator('[data-choose-project]').first().isDisabled())
    await page.goto(origin+'/index.html#/library')
    await page.locator('[data-hub-section=widgets]').click()
    await page.locator('[data-hub-section=widgets][aria-pressed=true]').waitFor()
    await page.locator('[data-library-panel=design]').click()
    await page.locator('[data-design-search]').waitFor()
    await page.locator('[data-design-entry]').first().waitFor()
    assert.equal(await page.locator('iframe[src*="gallery"]').count(),0)
    assert.deepEqual(requests,[])
  })
}

async function verify(folder){
  assert(dirname(folder)===output&&/^consumer-[a-z0-9_-]+$/i.test(relative(output,folder)))
  confined(output,folder)
  const envHome=join(folder,'state')
  const runtime=join(folder,'runtime')
  const orders=join(folder,'orders')
  const cli=join(runtime,'ui-manager.exe')
  const portable=join(output,'portable')
  copy(portable,runtime,files(portable,/^(?:ui-manager(?:-mcp)?\.exe|THIRD_PARTY_NOTICES\.md|THIRD_PARTY_RUST\.txt|(?:registry|packages|tools|schemas)\/.+)$/))
  assert(existsSync(join(runtime,'ui-manager-mcp.exe')))
  assert(raw(join(runtime,'THIRD_PARTY_RUST.txt')).includes('https://crates.io/crates/httparse/'))
  install(runtime,false)
  assert(!existsSync(join(runtime,'packages/target-vue3/dist/cli.js')))
  mkdirSync(orders)
  run(cli,['new','--target','vue3','--json'],orders,{UI_MANAGER_HOME:envHome})
  install(orders,true)
  const detached=join(folder,'without-tools')
  copy(runtime,detached,['tools/adapters/doctor.mjs'])
  const noCli=JSON.parse(run(process.execPath,[join(detached,'tools/adapters/doctor.mjs'),'--workspace-dir',orders,'--json'],runtime))
  assert.equal(noCli.checks.cli,false,'Workspace or cwd must not supply a CLI')
  assert.deepEqual(read(join(orders,'.ui-manager.json')).pages.map(p=>p.id),['home'])
  assert(!existsSync(join(orders,'src/orders.ts')))
  assert(!existsSync(join(runtime,'packages/target-vue3/example')))
  assert(!existsSync(join(runtime,'tools/adapters/lab.mjs')))
  assert(!existsSync(join(orders,'node_modules/@ui-manager/target-vue3/runtime')))
  const original=sha(raw(join(orders,'src/views/HomeView.vue')))
  exercise(orders,envHome,cli)
  await production(orders)
  assert.equal(original,sha(raw(join(orders,'src/views/HomeView.vue'))))
  const extensions=await verifyExtensions(orders)
  await verifyDesktop(folder,runtime,envHome,cli)
  console.log(JSON.stringify({installed:'starter+desktop',isolated:true,emptyProject:true,extensions}))
}

async function verifyDesktop(folder,runtime,envHome,cli){
  const desktop=join(folder,'apps/desktop')
  const source=join(root,'apps/desktop')
  const approved=designInputs()
  const snapshot=files(join(runtime,design),/^[\w./-]+$/).map(path=>[design+path,raw(join(runtime,design,path))])
  assertExactInputs(snapshot,approved)
  copy(runtime,folder,approved.map(([name])=>name))
  const workspaceFiles=['index.html','tsconfig.json','.ui-manager.json','.ui-manager/lock.json']
  copy(source,desktop,workspaceFiles)
  const src=join(source,'src')
  for(const path of files(src,/^[\w./-]+$/)){
    if(path.startsWith('ui-gen/'))continue
    if(path!=='components/upstream/NOTICES.txt'&&!/\.(?:vue|ts|mjs|js|css|svg|json|png)$/.test(path))continue
    copy(source,desktop,['src/'+path])
  }
  // The preview library belongs to the desktop build, not to starter projects
  // or the shipped compiler. Never resolve it from a parent workspace.
  const pinned=read(join(root,'package-lock.json')).packages['node_modules/reka-ui']
  write(join(desktop,'package.json'),JSON.stringify({private:true,type:'module',
    devDependencies:{'reka-ui':pinned.version}}))
  install(desktop,true)
  const actual=read(join(desktop,'package-lock.json')).packages['node_modules/reka-ui']
  assert.equal(actual.integrity,pinned.integrity,'Different Reka UI package')
  assert.equal(read(join(installed(desktop,'reka-ui'),'package.json')).version,pinned.version)
  exercise(desktop,envHome,cli)
  await production(desktop,approved)
  const dist=join(desktop,'dist')
  verifyRendererFiles(files(dist,/^[\w./-]+$/).map(name=>[name,raw(join(dist,name))]))
  await desktopFallback(desktop)
}

export function consumers(){
  const folder=mkdtempSync(join(output,'consumer-'))
  try{
    const flags=process.argv.includes('--desktop-stage=windows-stage-test')?['--phase4','--desktop-stage=windows-stage-test']:[]
    console.log(run(process.execPath,[fileURLToPath(import.meta.url),'--verify',folder,...flags]))
  }finally{rmSync(confined(output,folder),{force:true,recursive:true,maxRetries:3})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv[2]==='--verify')await verify(process.argv[3])
  else consumers()
}
