import assert from 'node:assert/strict'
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
let server,browser
try{
  server=await preview({build:rendererBuild,configFile:join(root,'apps/desktop/vite.config.mjs'),preview:settings})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({headless:true,executablePath})
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1340,height:950},serviceWorkers:'block'})
  page.setDefaultTimeout(9000)
  page.on('pageerror',e=>issues.push(e.message))
  page.on('console',e=>{if(e.type()==='error')issues.push(e.text())})
  const {events}=await attachProject(page,isolated)
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin)return route.continue()
    issues.push('Unexpected resource request: '+url.origin)
    return route.abort()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.goto(origin+'/#/gallery')
  await page.waitForURL(origin+'/#/library')
  await page.locator('[data-design-entry]').first().waitFor()
  assert.equal(await page.locator('iframe,[data-example]').count(),0)
  await page.locator('[data-design-entry]').first().click()
  await page.locator('[data-design-detail]').waitFor()
  assert.equal(await page.locator('[data-design-detail] [data-design-source-key]').count(),1)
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
  const leaveAndReturn=async()=>{
    await page.locator('#primary-rail a[href$="/library"]').press('Enter')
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
