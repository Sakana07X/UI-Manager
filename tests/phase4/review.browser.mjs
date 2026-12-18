import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {preview} from 'vite'
import {chromium} from 'playwright-core'
import {root,fixture,attachProject,rendererBuild} from './workbench.fixture.mjs'
import {evidenceDir} from './binding-batch.browser.mjs'

let cleanup
const isolated=fixture({after(fn){cleanup=fn}})
const before=isolated.digest()
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe')].find(path=>path&&existsSync(path))
const settings={host:'127.0.0.1',port:0,open:false}
const issues=[]
function wideProject(command,...args) {
  const result=isolated.run(command,...args)
  if(command==='read'){
    const row=result.draft.pages.find(page=>page.id==='studio').regions.main[0]
    assert.equal(row.grid,'3+6+3')
    row.columns=['600px','600px','180px']
  }
  return result
}

async function insertProjectIcon(page,project) {
  const binary=join(root,'target/debug',process.platform==='win32'?'ui-manager.exe':'ui-manager')
  await page.exposeBinding('searchIcons',({frame},args)=>{
    assert.equal(frame,page.mainFrame())
    assert.deepEqual(args,{projectId:project.id,query:'arrow',limit:30,lang:'zh'})
    return JSON.parse(execFileSync(binary,['icon','search',args.query,'--limit','30','--lang',args.lang,
      '--workspace-dir',isolated.workspace,'--json'],{encoding:'utf8',windowsHide:true,timeout:20000,
      env:{...process.env,UI_MANAGER_HOME:isolated.home}}))
  })
  await page.evaluate(()=>{
    const core=window.__TAURI__.core, invoke=core.invoke
    core.invoke=(name,args)=>name==='project_icon_search'?window.searchIcons(args):invoke(name,args)
  })
  const query=page.locator('[data-icon-query]')
  await query.fill('arrow')
  await query.press('Enter')
  const result=page.locator('[data-icon-result="tabler:arrow-down"]')
  assert.equal(await result.getAttribute('aria-pressed'),'false')
  await result.click()
  assert.equal(await result.getAttribute('aria-pressed'),'true')
  await page.locator('[data-icon-slot]').selectOption('clients')
  await page.locator('[data-insert-icon]').click()
  await page.getByText(/tabler:arrow-down → clients · 已插入草稿/).waitFor()
  const icon=page.locator('[data-canvas-block=clients] use[href$="#tabler:arrow-down"]')
  assert.equal(await icon.count(),1)
  await page.getByRole('button',{name:'放弃草稿修改'}).click()
  assert.equal(await icon.count(),0)
  assert.deepEqual(isolated.digest(),before)
}

async function revealBlock(page) {
  await page.setViewportSize({width:1280,height:450})
  const stage=page.locator('[data-slot=stage]')
  await stage.evaluate(el=>{el.scrollTop=0})
  const last=page.locator('[data-canvas-block=activity]')
  const visible=()=>last.evaluate(el=>{
    const box=el.getBoundingClientRect(),column=el.closest('[data-slot=stage]').getBoundingClientRect()
    return box.top>=column.top-1 && box.bottom<=column.bottom+1
  })
  assert.ok(!await visible())
  await page.locator('[data-outline=activity]').click()
  assert.ok(await visible(),'outline must reveal the selected block')
  await page.locator('[data-stage=live]').click()
  await page.locator('[data-stage=blueprint]').click()
  await last.waitFor()
  assert.ok(await visible(),'returning from live preview must reveal the selected block')
}

async function wideBlueprint(page) {
  await page.setViewportSize({width:1280,height:800})
  await page.locator('[data-studio-page-option=studio]').click()
  for(const mode of ['edit','review']){
    await page.locator('[data-workbench-mode='+mode+']').click()
    const frame=page.locator(mode==='edit'?'[data-page=studio] .studio-frame':'[data-page=review] .studio-frame')
    const third=frame.locator('[data-canvas-block=properties]')
    await third.filter({hasText:'180px'}).waitFor()
    assert.equal(await frame.locator('[data-app-shell]').count(),0)
    await page.locator('[data-toggle-shell]').click()
    assert.equal(await frame.locator('[data-app-shell]').count(),1)
    await third.scrollIntoViewIfNeeded()
    assert.ok(await frame.evaluate(el=>{
      el.scrollLeft=el.scrollWidth
      return getComputedStyle(el).overflowX==='auto' && el.scrollLeft>0 && el.clientHeight===el.scrollHeight
    }),mode+' must scroll only inside the wide blueprint')
    assert.ok(await third.evaluate(el=>{
      const box=el.getBoundingClientRect(),outer=el.closest('.studio-frame').getBoundingClientRect()
      return box.left>=outer.left && box.right<=outer.right && box.top>=outer.top && box.bottom<=outer.bottom &&
        el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))
    }),mode+' third track must be fully visible and reachable')
    await third.click()
    assert.equal(await third.getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('[data-outline=properties]').getAttribute('aria-pressed'),'true')
    if(mode==='edit')assert.match(await page.locator('[data-inspected-block]').innerText(),/属性检查器/)
    else assert.equal(await page.getByRole('combobox',{name:'区块',exact:true}).inputValue(),'properties')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
}

let server,browser
try{
  server=await preview({build:rendererBuild,configFile:join(root,'apps/desktop/vite.config.mjs'),preview:settings})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({headless:true,executablePath})
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1340,height:950},serviceWorkers:'block'})
  page.setDefaultTimeout(9000)
  page.on('pageerror',e=>issues.push(e.message))
  page.on('console',e=>{if(['error','warning'].includes(e.type()))issues.push(e.text())})
  const {events,project}=await attachProject(page,{...isolated,run:wideProject})
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin)return route.continue()
    issues.push('Unexpected resource request: '+url.origin)
    return route.abort()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.goto(origin+'/#/gallery')
  await page.waitForURL(origin+'/#/library')
  await page.locator('[data-library-panel=design]').click()
  await page.locator('[data-design-entry]').first().waitFor()
  assert.equal(await page.locator('iframe,[data-example]').count(),0)
  await page.locator('[data-design-entry]').first().click()
  await page.locator('[data-design-detail]').waitFor()
  assert.equal(await page.locator('[data-design-detail] [data-design-source-key]').count(),1)
  await page.locator('[data-library-panel=icons]').click()
  assert.equal(await page.locator('[data-project-icons] input[type=search]').count(),1)
  const bundled=page.locator('[data-public-icon]')
  await bundled.first().waitFor()
  assert.equal(await bundled.count(),240)
  assert.ok(await page.locator('.ui-shell > main').evaluate(el=>{
    el.scrollTop=180
    return el.scrollTop===180 && el.scrollWidth<=el.clientWidth && !window.scrollY &&
      [document.documentElement,document.body].every(root=>root.scrollHeight<=root.clientHeight)
  }))
  await page.locator('[data-icon-view=matrix]').click()
  assert.equal(await page.locator('[data-icon-concept]').count(),60)
  await page.locator('[data-icon-query]').fill('settings')
  assert.equal(await bundled.count(),4)
  await insertProjectIcon(page,project)
  await page.goto(origin+'/#/review')
  await page.locator('[data-canvas-block]').first().waitFor()
  assert.equal(await page.locator('iframe').count(),0)
  await page.locator('[data-canvas-block=clients]').press('Enter')
  assert.equal(await page.getByRole('combobox',{name:/区块/}).inputValue(),'clients')
  await page.locator('[data-viewport="375"]').click()
  assert((await page.locator('.studio-canvas').boundingBox()).width<=378)
  const editor=page.getByLabel('批注内容',{exact:true})
  await editor.fill('保留区块草稿')
  await page.locator('[data-canvas-block=diagnostics]').press('Enter')
  assert.equal(await editor.inputValue(),'')
  await page.locator('[data-canvas-block=clients]').press('Enter')
  assert.equal(await editor.inputValue(),'保留区块草稿')
  // An unsent note belongs to the selected page and block, never the live preview.
  const folder=evidenceDir()
  const target=page.getByRole('combobox',{name:'区块',exact:true})
  assert.equal(await target.locator('option[value=diagnostics]').textContent(),'工作区诊断')
  const leaveAndReturn=async()=>{
    await page.locator('#primary-rail a[href$="/library"]').press('Enter')
    await page.locator('[data-library-panel=design]').click()
    await page.locator('[data-design-entry]').first().waitFor()
    await page.locator('#primary-rail a[href$="/studio"]').press('Enter')
    await page.locator('[data-workbench-mode=review]').press('Enter')
    await page.locator('[data-canvas-block]').first().waitFor()
    await editor.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  }
  await leaveAndReturn()
  if(folder)await page.screenshot({path:join(folder,'zh-1340-note-return.png'),animations:'disabled'})
  assert.deepEqual({
    text:await editor.inputValue(),target:await target.inputValue(),
    writes:events.filter(e=>e[1]==='review add').length,
    persisted:await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('保留区块草稿'))
  },{text:'保留区块草稿',target:'clients',writes:0,persisted:false},'Returning from Design library lost the unsent section note or its target')
  await page.locator('[data-note-draft]').waitFor()
  await page.locator('[data-studio-page-option=studio]').click()
  await page.locator('[data-canvas-block=tree]').waitFor()
  await target.locator('option[value=tree]').filter({hasText:'页面与区块'}).waitFor({state:'attached'})
  assert.equal(await editor.inputValue(),'')
  await page.locator('[data-studio-page-option=connect]').click()
  await page.locator('[data-canvas-block=clients]').waitFor()
  assert.equal(await editor.inputValue(),'保留区块草稿')
  assert.equal(await target.inputValue(),'clients')
  await page.locator('[data-outline=""]').click()
  assert.equal(await target.inputValue(),'')
  await editor.fill('整页临时批注')
  await leaveAndReturn()
  assert.equal(await target.inputValue(),'')
  assert.equal(await editor.inputValue(),'整页临时批注')
  await editor.fill('')
  await target.selectOption('clients')
  assert.equal(await editor.inputValue(),'保留区块草稿')
  const note='请核对页面说明字数'
  await page.getByLabel('批注内容',{exact:true}).fill(note)
  await button('添加批注').click()
  await page.getByText(note,{exact:true}).waitFor()
  assert.equal(await page.locator('[data-review-status=open] strong').innerText(),'项目页面与绑定')
  await page.locator('[data-workbench-mode=review] span').filter({hasText:'1'}).waitFor()
  assert.equal(events.filter(e=>e[1]==='review add').length,1)
  await page.locator('[data-canvas-block=clients] .count').filter({hasText:'1'}).waitFor()
  await page.locator('[data-studio-page-option=studio]').click()
  await page.locator('[data-canvas-block=tree]').waitFor()
  assert.equal(await page.getByText(note,{exact:true}).count(),0)
  await page.locator('[data-studio-page-option=connect]').click()
  await page.getByText(note,{exact:true}).waitFor()
  await target.selectOption('clients')
  assert.equal(await editor.inputValue(),'')
  assert.equal(await page.locator('[data-note-draft]').count(),0)
  await editor.fill('仅本次会话')
  await page.reload()
  await page.getByText(note,{exact:true}).waitFor()
  assert.equal(await page.locator('iframe').count(),0)
  await page.setViewportSize({width:375,height:667})
  await page.locator('[data-canvas-block=clients]').press('Enter')
  assert.equal(await target.inputValue(),'clients')
  assert.equal(await page.locator('[data-outline=clients]').getAttribute('aria-pressed'),'true')
  assert.equal(await editor.inputValue(),'')
  assert.equal(events.filter(e=>e[1]==='review add').length,1)
  assert.ok(await editor.evaluate(el=>el===document.activeElement))
  assert.deepEqual(await page.evaluate(()=>document.getAnimations().map(a=>a.animationName)),[])
  assert(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))
  await revealBlock(page)
  await wideBlueprint(page)
  await page.evaluate(()=>{
    const invoke=window.__TAURI__.core.invoke
    window.__TAURI__.core.invoke=async(name,args)=>{
      const result=await invoke(name,args)
      return args?.op==='review pull'?{...result,cursor:'more'}:result
    }
  })
  await page.locator('[data-studio-page-option=connect]').click()
  const partial=page.locator('[data-workbench-mode=review][title*="加载更多"]')
  await partial.waitFor()
  await page.locator('[data-workbench-mode=edit]').click()
  await partial.waitFor()
  assert.equal(await page.locator('[data-outline=clients] b').count(),0)
  const developer=page.locator('[data-slot=properties] [data-developer]')
  await page.locator('[data-canvas-block=clients]').click()
  assert.equal(await developer.locator('.source-details').count(),0)
  await page.locator('.settings-open').click()
  const expert=page.getByRole('switch',{name:'专家模式'})
  assert.equal(await expert.isChecked(),false)
  await expert.check()
  await page.locator('#primary-rail a[href$="/studio"]').click()
  await developer.locator('summary').click()
  assert.match(await developer.innerText(),/#clients[\s\S]*<ProjectPages \/>[\s\S]*button · details · input · textarea/)
  assert.deepEqual(issues,[])
  await page.locator('[data-canvas-block=diagnostics]').click()
  assert.equal(await page.locator('.studio-canvas code,.studio-canvas .tags').count(),0)
  await developer.locator('summary').click()
  assert.match(await developer.innerText(),/#diagnostics[\s\S]*<Diagnostics \/>/)
  await page.locator('[data-canvas-block=clients]').click()
  await developer.locator('summary').click()
  assert.match(await developer.innerText(),/#clients[\s\S]*button[\s\S]*textarea/)
  assert.deepEqual(isolated.digest(),before)
  assert.deepEqual(issues,[])
  console.log('PASS: native design library, real project CLI notes, section scope, reload and immutable project')
} catch(error){
  if(issues.length)console.error(issues)
  const page=browser?.contexts()[0]?.pages()[0]
  if(page)console.error(await page.locator(".stage-panel, .queue").allInnerTexts())
  throw error
} finally {
  await browser?.close()
  await server?.close()
  cleanup()
}
