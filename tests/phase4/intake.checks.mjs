import assert from 'node:assert/strict'
import {lstatSync,readFileSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {desktop} from '../../tools/sync/private.mjs'
import {root,read} from './workbench.fixture.mjs'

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

const bsd=readFileSync(new URL('../../tools/windows/licenses/alloc-stdlib.txt',import.meta.url),'utf8')
const clauses={
  'MIT':'Permission is hereby granted, free of charge. Provided "as is" without warranty.',
  'Apache-2.0':'Apache License,\n Version 2.0\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n2. Grant of Copyright License.',
  'BSD-2-Clause':bsd.replace(/^3\. [^\r\n]+\r?\n/m,''),
  'BSD-3-Clause':bsd,
  'ISC':'Permission to use, copy, modify, and/or distribute this software.\nTHE AUTHOR DISCLAIMS ALL WARRANTIES.',
  'CC-BY-4.0':'Creative Commons Attribution 4.0 International Public License\nBy exercising the Licensed Rights.\nSection 3 – License Conditions.',
}

export async function checkPreview(page,el,go,icons,open){
  await go('library')
  await el('library-panel=design').click()
  await el('design-sub=private').click()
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
  await el('library-panel=design').click()
  await el('design-sub=private').waitFor()
}

async function captureTarget(detail,size){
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

export async function checkDestinations(page,el,project,digest,width){
  // A file-based router commonly produces several pages titled "index".
  // Exercise actual CLI sections without changing the disposable project's sources.
  const untouched=digest()
  const detail=page.locator('[data-project-icons] .icon-detail')
  const picker=detail.locator('select').first()
  const destinations=await picker.locator('option').allTextContents()
  assert.notEqual(destinations[0],destinations[1],'Two index pages are indistinguishable: '+JSON.stringify(destinations.slice(0,2)))
  for(const [i,{id}] of project.pages.slice(0,2).entries()){
    assert.ok(destinations[i].includes('index') && destinations[i].includes(id),destinations[i])
  }
  const slot=el('icon-slot'), insert=el('insert-icon')
  for(const size of [375,1160]){
    await page.setViewportSize({width:size,height:760})
    await slot.selectOption('diagnostics')
    await picker.press('ArrowDown')
    assert.equal(await picker.inputValue(),'studio')
    await slot.selectOption('tree')
    assert.ok((await insert.innerText()).includes('studio'))
    assert.ok((await detail.innerText()).includes(project.pages[1].view))
    await width()
    await captureTarget(detail,size)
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

export async function checkBatch(page,el,{workspace,home}){
  await el('library-panel=design').click()
  await el('design-sub=private').click()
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
  await el('library-panel=design').click()
  await el('design-sub=private').click()
  await el('private-library').waitFor()
}

export async function checkProjectScope(page,el){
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

export async function checkKit(page,el,{workspace,home}){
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

export async function mockAuthorReplies(page){
  await page.evaluate(()=>{
    const api=window.__TAURI__.core
    window.restoreInvoke=api.invoke
    window.commands=[]
    api.invoke=async (cmd,args)=>{
      window.commands.push([cmd,args.review])
      if(cmd.startsWith('intake_cancel'))return {status:'cancelled'}
      const row={id:'ink',name:'ink',kind:'palette',fileName:'ink.hex',status:'ready',digest:'a'.repeat(64)}
      const preview={scope:'project',review:'review',author:window.replyAuthor}
      if(args.folder){row.author=preview.author;delete preview.author}
      return cmd==='intake_choose'?{...preview,...row,license:'owned',rows:[]}:{...preview,items:[row],truncated:false}
    }
  })
}
