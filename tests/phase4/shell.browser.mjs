import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { attachProject,fixture,rendererBuild,root } from './workbench.fixture.mjs'
import { preview } from 'vite'
const app = join(root, 'apps/desktop'), configFile = join(app, 'vite.config.mjs')
const executablePath = [process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(path => path && existsSync(path))
const home = process.env.UI_MANAGER_HOME = mkdtempSync(join(root,'target/shell-test-'))
const binary = join(root, 'target/debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
async function checkStartup(page,url,isolated) {
  const result = spawnSync(binary, ['context','--page','connect','--workspace-dir',app,'--json'],
    {cwd:root, encoding:'utf8', windowsHide:true, timeout:30000})
  assert.equal(result.status, 0, result.stderr)
  const task = JSON.parse(result.stdout).task
  await attachProject(page,isolated)
  await page.addInitScript(() => {
    const state=window.splashState=[]
    const overflow=()=>[document.documentElement,document.body].map(el=>getComputedStyle(el).overflowY)
    document.addEventListener('readystatechange',()=>{ window.bootOverflow=overflow() },{once:true})
    new MutationObserver(() => {
      const splash=document.getElementById('app-splash')
      if(!splash || splash.dataset.leaving!=='true' || state.length)return
      const style=getComputedStyle(splash)
      state.push(overflow(),getComputedStyle(document.querySelector('.ui-shell > main')).overflowY,style.pointerEvents,style.backdropFilter,style.backgroundColor,
        splash.querySelector('img').src,document.querySelector('.brand img').src,splash.querySelector('.splash-logo').offsetWidth)
    }).observe(document,{attributes:true,subtree:true,attributeFilter:['data-leaving']})
  })
  await page.goto(url)
  await page.locator('[data-project-state=ready]').waitFor()
  const feed = await page.evaluate(()=>fetch('/__ui-manager/activity',
    {headers:{'X-UI-Manager':'workbench'},signal:AbortSignal.timeout(5000)}).then(res=>res.json()))
  assert.equal(feed.events[0]?.command,'context')
  assert.equal(feed.usage?.calls,1)
  assert.ok(feed.usage.estimatedTokens > 0)
  assert.ok(!JSON.stringify(feed).includes(task))
  assert.deepEqual(Object.keys(feed.events[0]).sort(),['command','duration','entry','ok','page'])
  assert.equal((await page.request.get(url + '/__ui-manager/activity')).status(),403)
  await page.getByText(/只读检查/).waitFor()
  assert.equal(await page.locator('dd.pass').count(),5)
}
async function checkSplash(page) {
  await page.locator('#app-splash').waitFor({state:'detached'})
  const icon=await page.locator('link[rel="icon"]').evaluate(link=>link.href)
  const [leavingOverflow,locked,pointer,filter,background,...brand]=await page.evaluate(()=>window.splashState)
  assert.deepEqual(await page.evaluate(()=>window.bootOverflow),['hidden','hidden'])
  assert.deepEqual(leavingOverflow,['hidden','hidden'])
  const main=page.locator('.ui-shell > main')
  assert.ok(await page.evaluate(()=>[document.documentElement,document.body].every(el=>
    getComputedStyle(el).overflowY==='hidden' && el.scrollHeight<=el.clientHeight)))
  await main.evaluate(el=>el.scrollTop=100)
  assert.ok(await main.evaluate(el=>el.scrollTop>0 && !window.scrollY && el.getBoundingClientRect().top===52))
  assert.deepEqual([locked,pointer],['hidden','none'])
  assert.match(filter,/^blur\(22px\) saturate\((1\.45|145%)\)$/)
  assert.match(background,/^rgba\(.+, 0\.\d+\)$/)
  assert.deepEqual(brand,[icon,icon,112])
  const brandSize=await page.locator('.brand img').evaluate(img=>[img.naturalWidth,img.parentElement.offsetWidth,img.parentElement.offsetHeight])
  assert.deepEqual(brandSize,[256,30,30])
}
async function checkExpertAndRail(page,{settings,trigger,home}) {
  const button = name => page.getByRole('button',{name,exact:true})
  assert.deepEqual(await page.locator('.rail-heading').allTextContents(),['工作流','资产库','系统'])
  assert.equal(await page.locator('#primary-rail a').count(),6)
  const toggleExpert = async expected => {
    await trigger.press('Enter')
    const option=settings.getByRole('switch',{name:'专家模式'})
    assert.equal(await option.isChecked(),!expected)
    await option.press('Space')
    assert.equal(await option.isChecked(),expected)
    await home.press('Enter')
    await settings.waitFor({state:'hidden'})
  }
  assert.equal(await page.locator('.rail-tools button').count(),1)
  await toggleExpert(true)
  await page.locator('[data-connect-agent]').press('Enter')
  const setup=page.locator('#agent-setup')
  await setup.getByRole('radio',{name:/MCP stdio/}).check()
  assert.equal(await setup.locator('[data-agent-external]').textContent(),'外部客户端未验证')
  assert.equal(await setup.locator('[data-agent-settings]').count(),0)
  await setup.getByRole('radio',{name:/MCP stdio/}).press('Escape')
  await setup.waitFor({state:'detached'})
  assert.ok(await page.locator('[data-connect-agent]').evaluate(el=>el===document.activeElement))
  await toggleExpert(false)
  assert.equal(await button('任务用量').count(),0)
  assert.equal(await page.locator('[data-slot=usage]').count(),0)
  await page.locator('#primary-rail a[href$="/sources"]').press('Enter')
  await page.locator('[data-page=sources]').waitFor()
  assert.ok(await page.locator('.workspace-rail').evaluate(el=>el.scrollHeight===el.clientHeight && el.clientHeight===innerHeight-52))
  await home.press('Enter')
  await button('折叠导航').press('Enter')
  assert.equal(await page.locator('#primary-rail').evaluate(el => el.offsetWidth),56)
  await button('展开导航').press('Enter')
  assert.equal(await page.locator('#primary-rail').evaluate(el => el.offsetWidth),220)
}
async function checkPreferences(page,{settings,trigger,home,dom,ink}) {
  await trigger.press('Enter')
  await settings.waitFor()
  assert.ok(await trigger.evaluate(el=>el===document.activeElement))
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.equal(await ink.getByRole('radio').count(),2)
  assert.equal(await dom.getAttribute('data-ink'),'february-ink')
  assert.ok(await ink.getByRole('radio',{name:'二月墨蓝'}).isChecked())
  await ink.getByRole('radio',{name:'二月墨蓝'}).press('ArrowRight')
  assert.ok(await ink.getByRole('radio',{name:'瑞士黑白'}).isChecked())
  assert.equal(await dom.getAttribute('data-ink'),'swiss-ink')
  assert.equal(await dom.getAttribute('data-theme'),'light')
  const swiss=async (hex,color,inverse)=>{
    await settings.getByRole('switch').check()
    await settings.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)))
    assert.deepEqual(await settings.evaluate(el=>{
      const style=selector=>getComputedStyle(el.querySelector(selector))
      return [getComputedStyle(document.documentElement).getPropertyValue('--ui-brand').trim().toUpperCase(),
        style('[data-variant=primary]').backgroundColor,style('[data-variant=primary]').color,
        style('[data-workbench-ink] input:checked').accentColor,style('[role=switch]').backgroundColor]
    }),[hex,color,inverse,color,color])
  }
  await swiss('#18181B','rgb(24, 24, 27)','rgb(255, 255, 255)')
  await settings.getByRole('radio',{name:'English'}).check()
  assert.equal(await dom.getAttribute('lang'),'en')
  assert.equal(await ink.getByRole('radio',{name:'February Ink'}).count(),1)
  assert.ok(await ink.getByRole('radio',{name:'Swiss Ink'}).isChecked())
  await settings.getByRole('radio',{name:'Dark'}).check()
  await swiss('#F4F4F5','rgb(244, 244, 245)','rgb(9, 9, 11)')
  await home.press('Enter')
  await settings.waitFor({state:'hidden'})
  assert.equal(await home.getAttribute('aria-label'),'Workspace')
  assert.ok(await home.evaluate(el=>el===document.activeElement))
}
async function run(browser,url,isolated) {
  const page = await browser.newPage({viewport:{width:1280,height:770},colorScheme:'light'}), errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(10000)
  const dom = page.locator('html'), settings=page.locator('[data-page=settings]')
  const trigger=page.locator('.settings-open'), home=page.locator('#primary-rail a[href$="/connect"]')
  const ink=settings.locator('[data-workbench-ink]')
  const controls={settings,trigger,home,dom,ink}
  await checkStartup(page,url,isolated)
  await checkSplash(page)
  await checkExpertAndRail(page,controls)
  await checkPreferences(page,controls)
  await page.reload()
  await page.getByRole('heading',{name:'Workspace',exact:true}).waitFor()
  assert.equal(await dom.getAttribute('data-theme'),'dark')
  assert.equal(await dom.getAttribute('data-ink'),'swiss-ink')
  assert.equal(await page.locator('.rail-tools [aria-pressed]').count(),0)
  assert.equal(await page.locator('[data-appearance-toggle] .rail-label').innerText(),'Switch to light')
  await trigger.press('Enter')
  assert(await settings.getByRole('switch',{name:'Expert mode'}).isChecked())
  assert(await settings.getByRole('radio',{name:'Dark'}).isChecked())
  assert.ok(await ink.getByRole('radio',{name:'Swiss Ink'}).isChecked())
  await ink.getByRole('radio',{name:'Swiss Ink'}).press('ArrowLeft')
  assert.equal(await dom.getAttribute('data-ink'),'february-ink')
  assert.equal(await dom.getAttribute('data-theme'),'dark')
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('ui-manager:workbench:v1')).ink),'february-ink')
  await home.press('Enter')
  await settings.waitFor({state:'hidden'})
  await page.locator('.expert-details').waitFor()
  await checkNavigation(page,url,dom)
  assert.deepEqual(errors,[])
  await page.close()
  const empty=await browser.newPage()
  await empty.goto(url+'/#/agent')
  await empty.locator('[data-page=agent]').waitFor()
  assert.ok(await empty.locator('.ui-shell > main,.workspace-rail').evaluateAll(nodes=>nodes.length===2 && nodes.every(el=>el.scrollHeight<=el.clientHeight)))
  await empty.close()
  console.log('Desktop shell: projected activity, usage privacy, keyboard, focus, theme, language, preferences, slots and seven routes passed')
}
async function checkNavigation(page,url,dom) {
  const noOverflow = async () => assert.ok(await dom.evaluate(el => el.scrollWidth <= innerWidth),page.url())
  await page.emulateMedia({reducedMotion:'reduce',forcedColors:'active'})
  await page.setViewportSize({width:320,height:690})
  await noOverflow()
  const rail = page.getByRole('navigation',{name:'Main navigation'})
  assert.equal(await rail.getByRole('link').count(),6)
  const mode=id=>page.locator('[data-workbench-mode="'+id+'"]')
  for (const [id,label,slots] of [
    ['agent','Connect agent',['agent-guide']], ['sources','Private library & sources',['private-intake','official-sources']],
    ['settings','Settings & updates',['appearance','updates']], ['studio','Page studio',['tree','stage','properties']],
    ['library','Design library',['knowledge-library']], ['review','Page studio',['tree','stage','properties']],
    ['connect','Workspace',['clients','diagnostics','activity']],
  ]) {
    const target = rail.getByRole('link',{name:label,exact:true})
    await target.press('Enter')
    if(id==='review')await mode('review').press('Enter')
    await page.waitForURL(url + '/#/' + id)
    await page.locator('main [data-page="' + id + '"]').waitFor({state:'attached'})
    if (id==='studio') {
      assert.equal(await mode('edit').getAttribute('aria-current'),'page')
      await page.locator('.studio-panel').first().waitFor()
      assert.ok(await page.getByRole('button',{name:'Review changes',exact:true}).isDisabled())
      assert.ok(await page.getByRole('button',{name:/^Review undo/}).isDisabled())
    }
    assert.equal(await target.getAttribute('aria-current'),'page')
    assert.equal(await rail.locator('[aria-current=page]').count(),1)
    for(const slot of slots) assert.equal(await page.locator('main [data-slot="' + slot + '"]').count(),1)
    await noOverflow()
  }
  await checkHistoryAndScroll(page,url,mode)
}
async function checkHistoryAndScroll(page,url,mode) {
  for(const [step,id] of [['goBack','review'],['goBack','studio'],['goForward','review'],['goForward','connect']]){
    await page[step]()
    await page.waitForURL(url+'/#/'+id)
    if(id==='review')assert.equal(await mode('review').getAttribute('aria-current'),'page')
  }
  await page.goto(url+'/#/preview')
  await page.waitForURL(url+'/#/review')
  await mode('edit').press('Enter')
  await page.waitForURL(url+'/#/studio')
  const main=page.locator('.ui-shell > main')
  await page.locator('[data-page=studio]').waitFor()
  assert.equal(await main.evaluate(el=>{el.scrollTop=300;return el.scrollTop}),300)
  await mode('review').dispatchEvent('click')
  await page.locator('[data-page=review]').waitFor()
  assert.equal(await main.evaluate(el=>el.scrollTop),0)
  await mode('edit').press('Enter')
  await page.waitForFunction(()=>document.querySelector('[data-page=studio]')?.closest('main').scrollTop===300)
  await page.locator('.settings-open').click()
  await page.locator('[data-page=settings]').waitFor()
  assert.equal(await main.evaluate(el=>el.scrollTop),0)
}
async function checkStoredAppearance(page,url,toggle,root,expectMode) {
  const key='ui-manager:workbench:v1'
  await page.addInitScript(()=>document.addEventListener('readystatechange',
    ()=>{ window.bootInk=document.documentElement.dataset.ink },{once:true}))
  await page.goto(url+'/#/connect')
  await page.locator('[data-project-state=ready]').waitFor()
  assert.equal(await page.locator('#app-splash').count(),0)
  for(const initial of ['february-ink','swiss-ink','unknown-prior-theme']){
    await page.evaluate(([key,initial])=>localStorage.setItem(key,JSON.stringify({ink:initial,appearance:'light'})),[key,initial])
    await page.reload()
    await toggle.waitFor()
    assert.equal(await page.evaluate(()=>window.bootInk),initial==='unknown-prior-theme'?undefined:initial)
    assert.equal(await root.getAttribute('data-ink'),initial==='swiss-ink'?'swiss-ink':'february-ink')
    await toggle.press('Enter')
    assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).ink,key),initial)
  }
  for(const [pref,expected] of [[{dark:true},'dark'],[{theme:'dark'},'dark'],[{appearance:'light',dark:true},'light'],[{appearance:'system',theme:'dark'},'light']]){
    await page.evaluate(([key,pref])=>localStorage.setItem(key,JSON.stringify({ink:'swiss-ink',...pref})),[key,pref])
    await page.reload()
    await expectMode(expected,pref.appearance??expected)
  }
}
async function appearance(browser,url,isolated) {
  const page=await browser.newPage({colorScheme:'light',reducedMotion:'reduce'})
  page.setDefaultTimeout(7000)
  await attachProject(page,isolated)
  const toggle=page.locator('[data-appearance-toggle]'), root=page.locator('html')
  async function expectMode(theme,source) {
    await page.waitForFunction(expected=>document.documentElement.dataset.theme===expected,theme)
    assert.equal(await root.getAttribute('data-appearance'),source)
    assert.equal(await root.getAttribute('data-ink'),'swiss-ink')
    assert.equal(await root.evaluate(el=>getComputedStyle(el).colorScheme),theme)
    assert.equal(await page.locator('meta[name="color-scheme"]').getAttribute('content'),theme)
    assert.match(await toggle.getAttribute('aria-label'),theme==='dark'?/当前深色.*切换到浅色/:/当前浅色.*切换到深色/)
    assert.equal(await toggle.locator('.rail-label').innerText(),theme==='dark'?'切换到浅色':'切换到深色')
  }
  await checkStoredAppearance(page,url,toggle,root,expectMode)
  await page.emulateMedia({colorScheme:'dark'})
  await expectMode('dark','system')
  await toggle.press('Enter')
  await expectMode('light','light')
  await page.reload()
  await expectMode('light','light')
  await toggle.press('Space')
  await page.emulateMedia({colorScheme:'light'})
  await page.reload()
  await expectMode('dark','dark')
  await page.goto(url+'/#/studio')
  const canvas=page.locator('[data-canvas-theme]'), mode=page.locator('[data-canvas-mode]')
  await page.locator('[data-inspector=theme]').click()
  assert.equal(await canvas.getAttribute('data-canvas-theme'),'dark')
  await mode.locator('input[value=light]').check()
  assert.equal(await canvas.getAttribute('data-canvas-theme'),'light')
  await expectMode('dark','dark')
  await mode.locator('input[value=host]').check()
  assert.equal(await canvas.getAttribute('data-canvas-theme'),'dark')
  assert.ok(await page.getByRole('button',{name:'审阅差异'}).isDisabled())
  await page.close()
  console.log('Desktop appearance: old prefs, system change, explicit reload, canvas isolation and keyboard passed')
}
let server, browser, cleanup
try {
  const isolated = fixture({after(fn) { cleanup = fn }})
  process.env.UI_MANAGER_STUDIO_FIXTURE = isolated.workspace
  server = await preview({configFile,build:rendererBuild,preview:{port:0}})
  browser = await chromium.launch({headless:true, executablePath})
  const url = 'http://127.0.0.1:' + server.httpServer.address().port
  await run(browser,url,isolated)
  await appearance(browser,url,isolated)
} finally {
  await browser?.close()
  await server?.close()
  cleanup?.()
  rmSync(home,{recursive:true,force:true})
}
