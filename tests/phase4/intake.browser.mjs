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
const bsd=readFileSync(new URL('../../tools/windows/licenses/alloc-stdlib.txt',import.meta.url),'utf8')
const clauses={
  'MIT':'Permission is hereby granted, free of charge. Provided "as is" without warranty.',
  'Apache-2.0':'Apache License,\n Version 2.0\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n2. Grant of Copyright License.',
  'BSD-2-Clause':bsd.replace(/^3\. [^\r\n]+\r?\n/m,''),
  'BSD-3-Clause':bsd,
  'ISC':'Permission to use, copy, modify, and/or distribute this software.\nTHE AUTHOR DISCLAIMS ALL WARRANTIES.',
  'CC-BY-4.0':'Creative Commons Attribution 4.0 International Public License\nBy exercising the Licensed Rights.\nSection 3 – License Conditions.',
}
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
  await go('library')
  await el('library-panel=private').click()
  assert.match(await el('private-library').innerText(),/桌面应用/)
  assert.equal(await el('private-import').count(),0)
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
  await el('private-assets').waitFor()
  assert.equal(await el('import-source').count(),0)
  await page.locator('#primary-rail a[href$="/library"]').click()
  await el('library-panel=private').waitFor()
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
  await checkBatch(page,el)
  assert.equal(batch,undefined)
  assert.equal(calls.filter(c=>c==='intake_cancel_batch').length,1)
  await checkProjectScope(page,el)
  await checkKit(page,el)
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
  console.log('PASS private licenses, batch review and cancellation, kit exports, public catalog, 240 glyphs, no-bridge, isolated private conversion, cancellation, manual candidate, approved global copy, denial, duplicate, local icon search, draft, reviewed apply and compiled SVG')
}finally{
  await browser?.close()
  await server?.close()
  cleanup()
}

async function checkBatch(page,el){
  await el('library-panel=private').click()
  await el('private-import').click()
  await el('intake-scope').selectOption('global')
  await el('import-source').click()
  await el('intake-author').fill('Local designer')
  const licenses=['owned','MIT','Apache-2.0','BSD-2-Clause','BSD-3-Clause','ISC','CC-BY-4.0']
  assert.deepEqual(await el('intake-license').locator('option:enabled').evaluateAll(opts=>opts.map(o=>o.value)),licenses)
  for(const license of licenses.slice(1)){
    await el('intake-license').selectOption(license)
    assert.ok(await el('intake-notice').isVisible())
    assert.ok(await el('intake-files').isDisabled())
    await el('intake-notice').fill('Local designer')
    assert.ok(await el('intake-files').isDisabled())
    await el('intake-notice').fill('Copyright Local designer\n'+clauses[license])
    assert.ok(await el('intake-files').isEnabled())
  }
  await el('intake-license').selectOption('Apache-2.0')
  await el('intake-notice').fill('Copyright Local designer\n'+clauses['Apache-2.0'])
  await el('intake-files').click()
  await el('intake-batch').waitFor()
  assert.equal(await el('batch-status=ready').count(),2)
  assert.equal(await el('batch-status=material-only').count(),1)
  assert.equal(await el('batch-status=skipped').count(),1)
  assert.ok(await el('batch-commit').isDisabled())
  await el('batch-cancel').click()
  await el('intake-folder').waitFor()
  assert.ok(await el('intake-name').evaluate(input=>document.activeElement===input))
  assert.equal(desktop({workspace,home,op:'list',args:{scope:'user'}}).items.length,1)
  await el('intake-folder').click()
  await el('batch-approved').check()
  await el('batch-commit').click()
  await el('asset=mist').waitFor()
  assert.match(await el('private-assets').innerText(),/已收录 2 项。.*部分临时文件未清理/)
  assert.equal(desktop({workspace,home,op:'list',args:{scope:'user'}}).items.length,3)
  await page.locator('#primary-rail a[href$="/library"]').click()
  await el('library-panel=private').click()
  await el('private-library').waitFor()
}

async function checkProjectScope(page,el){
  await el('private-scope').selectOption('project')
  await page.evaluate(()=>{
    const api=window.__TAURI__.core
    const invoke=api.invoke
    api.invoke=(name,args)=>{
      if(name!=='project_choose')return invoke(name,args)
      api.invoke=invoke
      return new Promise(resolve=>{window.cancelChoice=()=>resolve(null)})
    }
  })
  await el('choose-project').click()
  await el('private-item=mist').waitFor()
  assert.equal(await el('private-scope').inputValue(),'')
  assert.ok(await el('private-scope').locator('option[value=project]').isDisabled())
  await page.evaluate(()=>window.cancelChoice())
  await page.waitForFunction(()=>!document.querySelector('[data-private-scope] option[value=project]').disabled)
}

async function checkKit(page,el){
  await el('private-item=mist').waitFor()
  await el('private-query').fill('designer')
  await el('private-scope').selectOption('global')
  await el('private-kind').selectOption('palette')
  await el('private-license').selectOption('Apache-2.0')
  assert.equal(await el('private-item').count(),1)
  await el('private-kit').click()
  await el('private-query').fill('ink')
  assert.doesNotMatch(await el('private-library').innerText(),/[a-z]:[\\/]|\/Users\/|\/home\//i)
  await el('private-kit').click()
  await el('kit-trigger').click()
  await el('kit-drawer').waitFor()
  for(const action of ['kit-copy','kit-copy-exec']){
    await el(action).click()
    const text=await page.evaluate(()=>window.copied)
    assert.match(text,/仅本地有效，未经审核不得分发/)
    assert.match(text,/本地私有 · 全局/)
    assert.match(text,/Local designer · Apache-2.0/)
    assert.match(text,/private:global:palette:ink/)
    assert.ok(!text.includes(home) && !text.includes(workspace))
    assert.doesNotMatch(text,/user-registry|overrides|[a-z]:[\\/]|file:\/\//i)
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await el('kit-to-studio').click()
  const goal=await el('design-brief').inputValue()
  assert.match(goal,/仅本地有效，未经审核不得分发/)
  assert.match(goal,/mist · Local designer · Apache-2.0/)
  assert.ok(!goal.includes(home) && !goal.includes(workspace))
  await page.goto(page.url().split('#')[0]+'#/library')
  await el('kit-trigger').click()
  await el('kit-clear').click()
  await page.keyboard.press('Escape')
}
