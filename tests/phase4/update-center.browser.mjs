import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { rendererBuild, root } from './workbench.fixture.mjs'

const executablePath = [
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(path => path && existsSync(path))

function desktop() {
  const calls = window.calls = []
  window.__TAURI__ = {core:{async invoke(...args) {
    calls.push(args)
    if (args[0] === 'desktop_update_inspect_offline') {
      if (window.rejectBundle) throw Error('private details')
      return window.bundle ?? {cancelled:true}
    }
    if (args[0] !== 'desktop_status') throw Error('Unexpected IPC')
    if (window.hold) await new Promise(resolve => { window.resume = resolve })
    const configured = !!window.feed
    const offlineRelease = window.unavailable ? {unavailable:true,current:null,staged:[]} :
      {current:'0.1.2',previous:'0.1.1',staged:['0.1.1','0.1.2'],
      rollbackAvailable:true,cliBackupAvailable:true}
    return {appVersion:'0.1.0',sourceId:'ABC123DEF456',project:null,updates:'unconfigured',
      updateInfo:{mode:configured?'configured':'offline-only',pubkeyConfigured:configured,
        pubkeyFingerprint:configured?'AB1234CD5678':null,endpointsCount:configured?1:0,
        requireSignedVersion:true,offlineRelease}}
  }}}
}

async function open(page, url, native) {
  if (native) await page.addInitScript(desktop)
  await page.goto(url)
  await page.locator('.settings-open').press('Enter')
  const dialog = page.getByRole('dialog')
  if (native) {
    await dialog.locator('[data-source-id]').waitFor()
    await dialog.getByRole('radio',{name:'English'}).check()
  }
  await dialog.locator('[data-updates-open]').press('Space')
  const center = dialog.locator('[data-update-center]')
  await center.getByText(native?'Offline only':'仅离线').waitFor()
  assert.equal(await dialog.locator('[data-updates-open]').getAttribute('aria-pressed'),'true')
  return center
}

async function inspect(page, center) {
  const button = center.getByRole('button',{name:/Inspect offline bundle/})
  await button.press('Enter')
  await center.getByText('Selection cancelled.').waitFor()
  assert(await button.evaluate(el => el === document.activeElement))
  await page.evaluate(() => {
    window.bundle = {version:'0.1.3',channel:'stable',artifactCount:4,filesComplete:true,signatureStatus:'no-trust-root'}
  })
  await button.press('Space')
  const result = center.locator('[data-update-result]')
  await result.getByText(/No offline trust root/).waitFor()
  assert.match(await result.innerText(),/0\.1\.3/)
  await page.evaluate(() => { window.bundle.signatureStatus='invalid' })
  await button.click()
  await result.getByText(/Invalid signature/).waitFor()
  await page.evaluate(() => { window.bundle.filesComplete=false })
  await button.click()
  await center.getByText(/Inspection failed/).waitFor()
  assert.equal(await result.count(),0)
  await page.evaluate(() => { window.rejectBundle=true })
  await button.click()
  await center.getByText(/Inspection failed/).waitFor()
  assert.doesNotMatch(await center.innerText(),/private details|0\.1\.3/)
  const calls = await page.evaluate(() => window.calls.filter(([cmd])=>cmd!=='desktop_status'))
  assert.deepEqual(calls,Array(5).fill(['desktop_update_inspect_offline']))
}

async function refresh(page, center) {
  const button = center.getByRole('button',{name:'Refresh status'})
  const count = () => page.evaluate(() => window.calls.length)
  const before = await count()
  await page.evaluate(()=>{ window.feed=true; window.hold=true })
  await button.press('Enter')
  await center.getByText('Refreshing local status…').waitFor()
  await button.evaluate(el => el.click())
  assert.equal(await count(),before+1)
  assert.doesNotMatch(await center.innerText(),/Local status refreshed/)
  await page.evaluate(()=>{ window.hold=false; window.resume() })
  await center.getByText('Local status refreshed.').waitFor()
  await center.getByText('Signed feed configured').waitFor()
  await center.getByText('AB1234CD5678').waitFor()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button',{name:'Appearance & theme'}).click()
  await dialog.getByText('Signed feed configured.',{exact:true}).waitFor()
  await dialog.locator('[data-updates-open]').click()
  await page.evaluate(()=>{ window.unavailable=true })
  await button.click()
  await center.getByText(/Local release status unavailable/).waitFor()
  assert.doesNotMatch(await center.innerText(),/Inactive|Local status refreshed|Staged versions/)
}

async function exercise(browser, url, native) {
  const page = await browser.newPage({viewport:{width:375,height:812},reducedMotion:'reduce'})
  const failures = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => failures.push(error.message))
  await page.route('**/*',route => {
    if (new URL(route.request().url()).origin === url) return route.continue()
    failures.push('Unexpected network request')
    return route.abort()
  })
  const center = await open(page,url,native)
  page.on('request', req => failures.push(req.resourceType()))
  if (native) {
    assert.equal(await center.locator('[data-source-id]').innerText(),'ABC123DEF456')
    assert.match(await center.innerText(),/0\.1\.1/)
    await refresh(page,center)
    await inspect(page,center)
  } else {
    assert.equal(await center.locator('button:disabled').count(),2)
    await center.getByText(/请在桌面端/).waitFor()
  }
  assert(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state:'hidden'})
  assert.deepEqual(failures,[])
  await page.close()
}

const server=await preview({configFile:join(root,'apps/desktop/vite.config.mjs'),build:rendererBuild,preview:{port:0}})
let browser
try {
  browser=await chromium.launch({headless:true,executablePath})
  const url='http://127.0.0.1:'+server.httpServer.address().port
  await exercise(browser,url,false)
  await exercise(browser,url,true)
  console.log('Offline preview, feed status and read-only desktop inspection passed')
} finally {
  await browser?.close()
  await server.close()
}
