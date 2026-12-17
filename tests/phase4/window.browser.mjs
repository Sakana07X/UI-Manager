// Exercise the title row without moving the user's desktop window.
// The Windows distribution separately checks WebView hit testing and native close behavior.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {preview} from 'vite'
import {rendererBuild, root} from './workbench.fixture.mjs'

const executablePath=[
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),
].find(file=>file && existsSync(file))
const server=await preview({configFile:join(root,'apps/desktop/vite.config.mjs'),build:rendererBuild,preview:{port:0}})
const origin='http://127.0.0.1:'+server.httpServer.address().port
const browser=await chromium.launch({headless:true,executablePath})
try {
  for (const host of ['browser','partial','other','nonwindows','main']) {
    const page=await browser.newPage({userAgent:host==='nonwindows'?'Mozilla Linux':'Mozilla Windows NT 10.0',
      colorScheme:'light',reducedMotion:'reduce'})
    page.setDefaultTimeout(6000)
    const issues=[]
    page.on('pageerror',e=>issues.push(e.message))
    await page.addInitScript(kind=>{
      window.actions=[]
      localStorage.setItem('ui-manager:workbench:v1',JSON.stringify({ink:'swiss-ink',appearance:'dark'}))
      if(kind==='browser') return
      let maximized=false
      const win={
        label:kind==='other'?'preview':'main',
        minimize:async()=>{window.actions.push('minimize')},
        toggleMaximize:async()=>{window.actions.push('toggle');maximized=!maximized},
        startDragging:async()=>{window.actions.push('drag')},
        isMaximized:async()=>maximized,
        isFocused:async()=>true,
        close:async()=>{window.actions.push('close');throw Error('Unavailable')},
      }
      if(kind==='partial') delete win.startDragging
      window.__TAURI__={window:{getCurrentWindow:()=>win}}
    },host)
    await page.goto(origin+'/#/connect')
    await page.locator('[data-project-state=empty]').waitFor()
    assert.equal(await page.locator('[data-appearance-toggle]').count(),1)
    assert.equal(await page.locator('[data-window-action]').count(),host==='main'?3:0)
    if(host==='main') {
      const focus = async locator => {
        assert(await locator.evaluate(el=>el===document.activeElement && el.matches(':focus-visible') &&
          parseFloat(getComputedStyle(el).outlineWidth)>=2 && getComputedStyle(el).outlineStyle!=='none'))
      }
      const controls=page.locator('[data-window-action]')
      const drag=page.locator('[data-window-drag]')
      for(const width of [1280,780,375,360,320]) {
        await page.setViewportSize({width,height:680})
        const bar=await page.locator('.workspace-bar').boundingBox()
        const gap=await drag.boundingBox()
        assert.equal(bar.height,52)
        assert(gap.width>=32)
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        assert(await controls.evaluateAll(buttons=>buttons.every(el=>{
          const rect=el.getBoundingClientRect()
          const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
          return el.contains(hit)&&rect.width>=32&&rect.y>=0&&rect.bottom<=52
        })))
      }
      await drag.dispatchEvent('mousedown',{button:2,detail:1})
      await drag.dispatchEvent('mousedown',{button:0,detail:1})
      await drag.dispatchEvent('mousedown',{button:0,detail:2})
      await page.getByRole('button',{name:'还原窗口'}).waitFor()
      await page.keyboard.press('Tab')
      await focus(controls.nth(0))
      await page.keyboard.press('Enter')
      await page.keyboard.press('Tab')
      await focus(controls.nth(1))
      await page.keyboard.press('Space')
      await page.getByRole('button',{name:'最大化'}).waitFor()
      await page.keyboard.press('Tab')
      await focus(controls.nth(2))
      await page.keyboard.press('Enter')
      await page.getByRole('alert').filter({hasText:'窗口操作未完成'}).waitFor()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Enter')
      await page.getByRole('alert').filter({hasText:'窗口操作未完成'}).waitFor({state:'detached'})
      assert.deepEqual(await page.evaluate(()=>window.actions),['drag','toggle','minimize','toggle','close','toggle'])
      const settings=page.locator('.settings-open')
      await settings.press('Enter')
      const toggle=page.getByRole('switch',{name:'专家模式'})
      await toggle.press('Space')
      assert(await toggle.isChecked())
      await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
      await toggle.waitFor({state:'detached'})
      assert.equal(await page.locator('.rail-tools button').count(),1)
      assert.equal(await page.locator('[data-appearance-toggle]').count(),1)
    }
    assert.deepEqual(issues,[])
    await page.close()
  }
  console.log('PASS: 52px title, hit targets, visible keyboard focus, drag dispatch, failed-action retry, native fallback')
} finally {
  await browser.close()
  await server.close()
}
