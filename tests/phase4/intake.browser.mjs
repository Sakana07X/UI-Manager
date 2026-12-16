// Production renderer, temporary project and real private conversion & compiler.
// Replace only native file selection, native approvals and clipboard in this test.
import assert from 'node:assert/strict'
import {existsSync,lstatSync,readFileSync,realpathSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {preview} from 'vite'
import {chromium} from 'playwright-core'
import {desktop} from '../../tools/sync/private.mjs'
import {root,fixture,attachProject,rendererBuild,read} from './workbench.fixture.mjs'

const sprite=readFileSync(join(root,'apps/desktop/src/assets/public-icons.svg'),'utf8')
const bundled={}
for(const [,id,box,style,d] of sprite.matchAll(/<symbol id="([^"]+)" viewBox="([^"]+)" ([^<>]+)><path d="([^"]+)"\/><\/symbol>/g)){
  bundled[id]={box,d,stroke:Number(style.match(/stroke-width="([.0-9]+)"/)?.[1]??0)}
}
assert.doesNotMatch(sprite,/<script|href=|onload=/i)
const summary=read(join(root,'apps/desktop/src/assets/source-index.json'))
assert.deepEqual(summary.counts,{registered:35,pending:18,excluded:13})
assert.deepEqual(Object.keys(summary).sort(),['counts','notices','sources'])
assert.deepEqual(summary.sources.map(i=>i.name),['Lucide Icons','Tabler Icons','Phosphor Icons','Heroicons'])
const expected={}
for (const [index,pack] of ['lucide','tabler','ph','heroicons'].entries()){
  const source=read(join(root,'registry/core/shared/icons/'+pack+'.index.json'))
  const row=summary.sources[index]
  assert.deepEqual(row,{name:row.name,license:source.source.licenseHint,version:source.source.version})
  const notice=readFileSync(join(root,'registry/core/shared/icons/licenses/'+pack+'.txt'),'utf8').replaceAll('\r\n','\n').trim()
  assert.ok(summary.notices.includes(notice))
  for (const [name,icon] of Object.entries(source.icons))
    expected[pack+':'+name]={d:icon.d,box:source.viewBox,stroke:source.strokeWidth??0}
}
assert.equal(Object.keys(expected).length,240)
assert.deepEqual(bundled,expected)
assert.doesNotMatch(summary.notices,/registry\/|sync-lock\.json|sources\.yaml/)

let cleanup,server,browser
const isolated=fixture({after(fn){cleanup=fn}})
const {workspace,home,digest}=isolated
const business=digest(true)
const before=readFileSync(join(workspace,'.ui-manager.json'),'utf8')
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe')].find(path=>path&&existsSync(path))
const binary=join(root,'target/debug/ui-manager'+(process.platform==='win32'?'.exe':''))
const issues=[]
const svg='<svg viewBox="0 0 20 20"><script>ignored()</script><circle cx="10" cy="10" r="7"/></svg>'
try{
  server=await preview({configFile:false,build:{outDir:rendererBuild.outDir??join(root,'apps/desktop/dist')},
    preview:{host:'127.0.0.1',port:0,open:false}})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({headless:true,executablePath})
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:375,height:760},serviceWorkers:'block'})
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>issues.push(e.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin)return route.continue()
    issues.push('External request')
    return route.abort()
  })
  const el=name=>page.locator('[data-'+name+']')
  const go=route=>page.goto(origin+'/#/'+route)
  const open=()=>page.locator('.settings-open').click()
  const icons=()=>page.locator('[data-library-panel=icons]').click()
  await go('library')
  await icons()
  assert.equal(await el('icon-query').count(),0)
  assert.equal(await el('public-icon').count(),240)
  for(const term of ['设置','SETTINGS']){
    await el('public-icon-query').fill(term)
    assert.deepEqual(await el('public-icon').allTextContents().then(items=>items.map(s=>s.trim())),
      ['lucide:settings','tabler:settings','ph:gear','heroicons:cog-6-tooth'])
  }
  await el('public-icon-query').fill('tabler:search')
  assert.equal(await el('public-icon').count(),1)
  assert.equal(await el('public-icon').getAttribute('data-public-icon'),'tabler:search')
  await open()
  await el('private-open').click()
  assert.equal(await el('import-source').count(),0)
  await page.keyboard.press('Escape')
  const {project}=await attachProject(page,isolated)
  // Synthetic native display metadata only. IDs, slots and CLI commands stay real.
  for(const item of project.pages.slice(0,2)){
    item.title='index'
    item.view='app/pages/admin/'+item.id+'/index.vue'
  }
  await page.reload()
  let stage,decline=false,serial=0
  const calls=[]
  const reviewIntake=(name,args,scope,act)=>{
    const expose=(result,fileName)=>{
      const review='opaque-'+(++serial)
      stage={...result,review}
      return {...result,scope:args.scope,review,fileName,sizeBytes:result.bytes,digest:result.sourceSha256}
    }
    if(name==='intake_copy'){
      const {id,kind,sha256}=args
      assert.equal(kind,'transition')
      assert.equal(scope,'project')
      return expose(act('copy',{id,kind,sha256}),id+'.json')
    }
    if (name==='intake_choose'){
      const {author,name:id,license}=args
      assert.equal(stage,undefined)
      assert.equal(license,'owned')
      if(id==='abort')return null
      const ext=id==='idea'?'vue':'svg'
      const source=ext==='svg'?svg:'<template>Quiet motion</template>'
      return expose(act('stage',{scope,license,author,name:id},{source,ext}),id+'.'+ext)
    }
    assert.equal(args.review,stage.review)
    const payload={stagingId:stage.stagingId}
    if(name==='intake_candidate'){
      const source=stage.handoff.match(/^Example: (.+)$/m)[1]
      return expose(act('candidate',payload,{source,ext:'json'}),'candidate.json')
    }
    assert.ok(['intake_cancel','intake_commit'].includes(name))
    if(name==='intake_commit' && decline){decline=false;throw Error('operation cancelled')}
    const result=act(name==='intake_cancel'?'cancel':'commit',payload)
    stage=undefined
    return {...result,scope:args.scope}
  }
  await page.exposeBinding('intakeFixture',({frame},name,args)=>{
    assert.equal(frame,page.mainFrame())
    calls.push(name)
    if(name==='project_icon_search'){
      assert.equal(args.projectId,project.id)
      assert.equal(args.limit,30)
      assert.match(args.query,/^(?:search|查找|round-mark)$/)
      return JSON.parse(execFileSync(binary,['icon','search',args.query,'--limit','30','--lang','zh','--workspace-dir',workspace,'--json'],
        {env:{...process.env,UI_MANAGER_HOME:home},encoding:'utf8',timeout:20000,windowsHide:true}))
    }
    const global=args.scope==='global'
    if(global)assert.ok(!('projectId' in args))
    else assert.equal(args.projectId,project.id)
    const scope=global?'user':'project'
    const act=(op,data,extra)=>desktop({workspace:global?home:workspace,home,op,args:data,...extra})
    if (name==='intake_list'){
      const list=act('list',{scope})
      for(const i of list.items)i.scope=args.scope
      return list
    }
    return reviewIntake(name,args,scope,act)
  })
  await page.evaluate(()=>{
    const original=window.__TAURI__.core.invoke
    window.__TAURI__.core.invoke=(name,args)=>name.startsWith('intake_') || name==='project_icon_search' ?
      window.intakeFixture(name,args) : original(name,args)
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value}}})
  })
  const choose=async name=>{
    await el('intake-name').fill(name)
    await el('intake-author').fill('Local designer')
    await el('intake-license').selectOption('owned')
    await el('intake-choose').click()
  }
  const commit=async()=>{
    assert.ok(await el('intake-commit').isDisabled())
    await el('intake-approved').check()
    await el('intake-commit').click()
  }
  const staged=status=>page.locator('[data-intake-preview][data-status="'+status+'"]').waitFor()
  const width=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await open()
  await el('sources-open').click()
  await el('source-catalog').waitFor()
  await el('source').nth(3).waitFor()
  assert.equal(await el('source').count(),4)
  await el('source-catalog').locator('input').fill('tabler')
  assert.equal(await el('source').count(),1)
  assert.deepEqual(calls,[])
  await el('private-open').click()
  await el('import-source').click()
  await el('intake-author').fill('Local designer')
  await el('intake-license').selectOption('MIT')
  await el('intake-name').fill('idea')
  assert.ok(await el('intake-choose').isDisabled())
  await choose('abort')
  await page.getByText('已取消文件选择。').waitFor()
  await choose('idea')
  await staged('material-only')
  assert.equal(await el('intake-commit').count(),0)
  await el('intake-scope').selectOption('global')
  await el('import-source').click()
  await choose('idea')
  await staged('material-only')
  await page.getByRole('button',{name:'复制所示资料与说明'}).click()
  assert.equal((await page.evaluate(()=>window.copied)).split('Quiet motion').length,2)
  await el('intake-candidate').click()
  await staged('ready')
  assert.match(await el('intake-preview').innerText(),/transition/)
  await width()
  decline=true
  await commit()
  await page.getByText('已取消，未写入资产。').waitFor()
  await commit()
  await el('asset').first().waitFor()
  await el('asset').first().locator('summary').click()
  await el('review-copy').click()
  await staged('ready')
  assert.equal(await el('intake-scope').inputValue(),'project')
  assert.equal(desktop({workspace,home,op:'list',args:{scope:'project'}}).items.length,0)
  await commit()
  await el('asset').first().waitFor()
  assert.equal(desktop({workspace,home,op:'list',args:{scope:'project'}}).items[0].kind,'transition')
  await el('import-source').click()
  await choose('round-mark')
  await staged('ready')
  await page.keyboard.press('Escape')
  await el('private-assets').waitFor({state:'detached'})
  assert.equal(stage,undefined)
  assert.equal(calls.filter(c=>c==='intake_cancel').length,2)
  await icons()
  await el('icon-query').fill('查找')
  await el('icon-query').press('Enter')
  await page.locator('[data-icon-result="tabler:search"] svg').waitFor()
  await el('copy-icon').click()
  assert.match(await page.evaluate(()=>window.copied),/tabler:search/)
  // A file-based router commonly produces several pages titled "index".
  // Exercise actual CLI sections without changing the disposable project's sources.
  {
    const untouched=digest()
    const detail=page.locator('[data-project-icons] .icon-detail')
    const picker=detail.locator('select').first()
    const destinations=await picker.locator('option').allTextContents()
    assert.notEqual(destinations[0],destinations[1],'Two index pages are indistinguishable: '+JSON.stringify(destinations.slice(0,2)))
    for(const [i,{id}] of project.pages.slice(0,2).entries()){
      assert.ok(destinations[i].includes('index') && destinations[i].includes(id),destinations[i])
    }
    const slot=el('icon-slot'), insert=el('insert-icon')
    const captureTarget=async size=>{
      const folder=join(root,'target','quality','binding-r26')
      const selected=process.env.UI_MANAGER_BINDING_EVIDENCE
      if(selected && resolve(selected)===folder){
        assert.equal(realpathSync(folder),join(realpathSync(root),'target','quality','binding-r26'))
        const path=join(folder,'icon-target-'+size+'.png')
        const prior=lstatSync(path,{throwIfNoEntry:false})
        assert.ok(!prior || (prior.isFile()&&prior.nlink===1))
        await detail.screenshot({path,animations:'disabled'})
      }
    }
    for(const size of [375,1160]){
      await page.setViewportSize({width:size,height:760})
      await slot.selectOption('diagnostics')
      await picker.press('ArrowDown')
      assert.equal(await picker.inputValue(),'studio')
      await slot.selectOption('tree')
      assert.ok((await insert.innerText()).includes('studio'))
      assert.ok((await detail.innerText()).includes(project.pages[1].view))
      await width()
      await captureTarget(size)
      await picker.press('ArrowUp')
      assert.equal(await picker.inputValue(),'connect')
      await slot.locator('option[value="diagnostics"]').waitFor({state:'attached'})
      assert.equal(await slot.inputValue(),'')
      assert.ok(await insert.isDisabled())
      assert.ok((await insert.innerText()).includes('connect'))
      assert.ok((await detail.innerText()).includes(project.pages[0].view))
      await width()
    }
    await page.setViewportSize({width:375,height:760})
    assert.deepEqual(digest(),untouched)
  }
  await el('import-svg').click()
  await choose('round-mark')
  await staged('ready')
  await commit()
  await page.locator('[data-icon-result="custom:round-mark"]').waitFor()
  await choose('round-mark')
  await staged('duplicate')
  assert.equal(await el('intake-commit').count(),0)
  await el('intake-cancel').click()
  await el('intake-name').waitFor()
  await el('import-svg').click()
  await width()
  await el('icon-slot').selectOption('diagnostics')
  await el('insert-icon').click()
  await page.getByText(/已插入草稿/).waitFor()
  const review=()=>page.getByRole('button',{name:'审阅差异',exact:true}).click()
  await review()
  const dialog=page.locator('.studio-dialog[open]')
  await dialog.waitFor()
  assert.match(await dialog.innerText(),/custom:round-mark/)
  assert.equal(readFileSync(join(workspace,'.ui-manager.json'),'utf8'),before)
  await dialog.getByRole('button',{name:'确认同步'}).click()
  await page.getByText('已同步并重新编译。').waitFor()
  const compiled=readFileSync(join(workspace,'src/ui-gen/connect.layout.vue'),'utf8')
  assert.match(compiled,/custom:round-mark/)
  assert.doesNotMatch(readFileSync(join(workspace,'src/ui-gen/icons-sprite.svg'),'utf8'),/ignored/)
  assert.deepEqual(digest(true),business)
  assert.deepEqual(issues,[])
  console.log('PASS public catalog, 240 glyphs, no-bridge, isolated private conversion, cancellation, manual candidate, approved global copy, denial, duplicate, local icon search, draft, reviewed apply and compiled SVG')
}finally{
  await browser?.close()
  await server?.close()
  cleanup()
}
