// Production renderer, temporary project and real private conversion & compiler.
// Simulate native file selection, malformed previews, approvals and clipboard.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {preview} from 'vite'
import {chromium} from 'playwright-core'
import {desktop} from '../../tools/sync/private.mjs'
import {root,fixture,attachProject,rendererBuild} from './workbench.fixture.mjs'
import {mockAuthorReplies,checkPreview,checkDestinations,checkBatch,checkProjectScope,checkKit} from './intake.checks.mjs'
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
  const open=()=>page.locator('#primary-rail a[href$="/sources"]').click()
  const icons=()=>page.locator('[data-library-panel=icons]').click()
  await go('library?source=glisse&source=unknown')
  assert.equal(await el('library-panel=components').getAttribute('aria-pressed'),'true')
  await go('sources')
  await el('browse-source').first().waitFor()
  assert.equal(await el('browse-source').count(),20)
  assert.match(await el('reference-source=glisse').innerText(),/7 条/)
  await el('browse-source=glisse').click()
  await page.waitForURL('**/#/library?source=glisse')
  assert.equal(await el('library-panel=design').getAttribute('aria-pressed'),'true')
  assert.equal(await el('design-source').inputValue(),'glisse')
  assert.equal(await el('design-entry').count(),7)
  await checkPreview(page,el,go,icons,open)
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
    return {...result,scope:args.scope,cleanupWarning:name==='intake_commit'}
  }
  let batch
  function batchFixture(name,args,act){
    if(name==='intake_choose_batch'){
      assert.equal(batch,undefined)
      assert.deepEqual(Object.keys(args).sort(),['choice','folder'])
      const {author,license,notice}=args.choice
      assert.equal(license,'Apache-2.0')
      assert.ok(notice.includes(author))
      const entries=['mist','ink','memo'].map(id=>{
        const ext=id==='memo'?'md':'hex'
        const source=ext==='md'?'Private notes':'#164697'
        return act('stage',{scope:'user',author,license,notice,name:id},{ext,source})
      })
      batch={review:'batch-'+(++serial),entries}
      const items=entries.map(({id,kind,ext,status,sourceSha256})=>({name:id,fileName:id+'.'+ext,id,kind,status,digest:sourceSha256}))
      items.push({name:'invalid',fileName:'invalid.json',status:'skipped',id:'invalid',kind:'—',digest:null})
      return {items,scope:'global',review:batch.review,truncated:false}
    }
    assert.equal(args.review,batch.review)
    const added=[]
    const commit=name==='intake_commit_batch'
    if(commit)assert.equal(args.approved,true)
    else assert.equal(name,'intake_cancel_batch')
    for(const {id,status,stagingId} of batch.entries){
      const write=commit && status==='ready'
      act(write?'commit':'cancel',{stagingId})
      if(write)added.push(id)
    }
    batch=undefined
    return commit?{scope:'global',added,failed:[],cleanup:false,cleanupWarning:true}:{status:'cancelled'}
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
    const destination=args.choice??args
    const global=destination.scope==='global'
    if(global)assert.ok(!('projectId' in destination))
    else assert.equal(destination.projectId,project.id)
    const scope=global?'user':'project'
    const act=(op,data,extra)=>desktop({workspace:global?home:workspace,home,op,args:data,...extra})
    if(name.endsWith('_batch'))return batchFixture(name,args,act)
    if (name==='intake_list'){
      const list=act('list',{scope})
      for(const i of list.items)i.scope=args.scope
      const unsafe=list.items.find(i=>i.id==='ink')
      if(unsafe){unsafe.author=home;unsafe.path=workspace}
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
  await el('source-catalog').waitFor()
  await el('source').nth(3).waitFor()
  assert.equal(await el('source').count(),4)
  assert.deepEqual(calls,['intake_list'])
  const mountCalls = calls.length
  await el('source-catalog').locator('input').fill('tabler')
  assert.equal(await el('source').count(),1)
  assert.deepEqual(calls.slice(mountCalls),[])
  await el('import-source').click()
  await checkAuthors(page,el)
  assert.deepEqual(calls.slice(mountCalls),[])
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
  assert.match(await el('private-assets').innerText(),/已收录：idea.*部分临时文件未清理/)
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
  await page.locator('#primary-rail a[href$="/library"]').click()
  await el('private-assets').waitFor({state:'detached'})
  assert.equal(stage,undefined)
  assert.equal(calls.filter(c=>c==='intake_cancel').length,2)
  await checkBatch(page,el,isolated)
  assert.equal(batch,undefined)
  assert.equal(calls.filter(c=>c==='intake_cancel_batch').length,1)
  await checkProjectScope(page,el)
  await checkKit(page,el,isolated)
  await icons()
  await el('icon-query').fill('查找')
  await el('icon-query').press('Enter')
  await page.locator('[data-icon-result="tabler:search"] svg').waitFor()
  await el('copy-icon').click()
  assert.match(await page.evaluate(()=>window.copied),/tabler:search/)
  await checkDestinations(page,el,project,digest,width)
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
  console.log('PASS private licenses, batch review and cancellation, kit exports, public catalog, 240 glyphs, no-bridge, isolated private conversion, cancellation, manual candidate, approved global copy, denial, duplicate, local icon search, draft, reviewed apply and compiled SVG')
}finally{
  await browser?.close()
  await server?.close()
  cleanup()
}
async function checkAuthors(page,el){
  const paths=['Lin (/Users/demo/work)','Lin (//server/share/document)']
  await mockAuthorReplies(page)
  await checkAuthorInput(page,el,paths)
  for(const author of paths){
    await page.evaluate(value=>{window.replyAuthor=value;window.commands=[]},author)
    await el('intake-choose').click()
    await el('intake-files').click()
    await el('intake-folder').click()
    assert.deepEqual(await page.evaluate(()=>window.commands),[
      ['intake_choose',undefined],['intake_cancel','review'],['intake_choose_batch',undefined],['intake_cancel_batch','review'],
      ['intake_choose_batch',undefined],['intake_cancel_batch','review'],
    ])
    assert.equal(await page.locator('[data-intake-preview],[data-intake-batch]').count(),0)
    assert.ok(!(await el('private-assets').innerText()).includes(author))
  }
  await page.evaluate(()=>{window.__TAURI__.core.invoke=window.restoreInvoke})
}
async function checkAuthorInput(page,el,paths){
  await el('intake-name').fill('ink')
  assert.equal(await el('intake-scope').inputValue(),'project')
  await el('intake-license').selectOption('owned')
  const buttons=page.locator('[data-intake-choose],[data-intake-files],[data-intake-folder]')
  assert.equal(await buttons.count(),3)
  for(const author of [...paths,'Lin (C:work)','Lin (file:notes)','Lin\\share','Lin\u202eabc','Lin\u0007abc']){
    await el('intake-author').fill(author)
    assert.equal(await el('intake-author').inputValue(),author)
    assert.deepEqual(await buttons.evaluateAll(list=>list.map(b=>{b.dispatchEvent(new MouseEvent('click'));return b.disabled})),[true,true,true])
    assert.deepEqual(await page.evaluate(()=>window.commands),[])
  }
  await el('intake-author').fill('Lin Chen')
}
