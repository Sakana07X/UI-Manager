// Use a temporary, offline browser profile with no app IPC and no system clipboard.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { parse,compileScript,compileTemplate } from '@vue/compiler-sfc'

const root=resolve(import.meta.dirname,'../..')
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/opt/google/chrome/chrome'].find(p=>p&&existsSync(p))
assert(executablePath,'Use an installed browser; no download')
const errors=[]
let server, browser
try {
  server=await preview({configFile:false,build:{outDir:join(root,'apps/desktop/dist')},preview:{host:'127.0.0.1',port:0,open:false}})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({headless:true,executablePath})
  for(const [lang,ink,appearance,width] of [['zh','february-ink','light',1160],['en','swiss-ink','dark',375],
     ['zh','february-ink','dark',375],['en','swiss-ink','light',1160]]) {
    console.log('Checking',lang,ink,appearance,width)
    const page=await browser.newPage({viewport:{width,height:width===375?720:820},serviceWorkers:'block',reducedMotion:width===375?'reduce':'no-preference'})
    page.setDefaultTimeout(5000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',msg=>{ if(msg.type()==='error')errors.push(msg.text()) })
    await page.route('**/*',r=>{
      if(new URL(r.request().url()).origin===origin) return r.continue()
      errors.push('Unexpected network request')
      return r.abort()
    })
    await page.addInitScript(prefs=>{
      localStorage.setItem('ui-manager:workbench:v1',JSON.stringify(prefs))
      window.copies=[]
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{if(window.deny)throw Error('Denied');window.copies.push(text)}}})
    },{lang,ink,appearance})
    await page.goto(origin+'/#/library')
    const click=selector=>page.locator(selector).click()
    const widthOk=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Viewport overflow')
    const choose=async name=>{
      await click('[data-upstream-select='+name+']')
      await page.locator('[data-upstream-detail='+name+']').waitFor()
      await widthOk()
    }
    await click('[data-library-panel=components]')
    await click('[data-hub-section=reka]')
    await choose('Accordion')
    const triggers=page.locator('[data-component-preview] button[aria-expanded]')
    assert.equal(await triggers.count(),3)
    assert.equal(await triggers.first().getAttribute('aria-expanded'),'true')
    await triggers.first().focus()
    await page.keyboard.press('ArrowDown')
    assert(await triggers.nth(1).evaluate(e=>e===document.activeElement))
    await page.keyboard.press('Space')
    await page.locator('[data-component-preview] button[aria-expanded=true]').waitFor()
    assert.equal(await triggers.nth(1).getAttribute('aria-expanded'),'true')
    await page.keyboard.press('Space')
    assert.equal(await triggers.nth(1).getAttribute('aria-expanded'),'false')
    await choose('Dialog')
    const open=page.locator('[data-component-preview] button')
    await open.click()
    const dialog=page.getByRole('dialog',{name:/Edit profile|编辑个人资料/})
    await dialog.waitFor()
    for(let i=0;i<4;i++) {
      await page.keyboard.press('Tab')
      assert(await dialog.evaluate(e=>e.contains(document.activeElement)))
    }
    await dialog.locator('input').fill('Not saved')
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await page.waitForFunction(()=>document.activeElement.matches('[data-component-preview] button'))
    assert(!await page.locator('[data-component-preview]').innerText().then(t=>t.includes('Not saved')))
    await open.click()
    await dialog.locator('input').fill('Changed preview')
    await dialog.getByRole('button',{name:/保存更改|Save changes/}).click()
    await dialog.waitFor({state:'hidden'})
    assert.match(await page.locator('[data-component-preview]').innerText(),/Changed preview/)
    await choose('Combobox')
    const combo=page.getByRole('combobox')
    await combo.click()
    const choices=page.getByRole('listbox')
    await choices.waitFor()
    await page.waitForFunction(()=>{
      const list=document.querySelector('[role=listbox]')?.getBoundingClientRect()
      const input=document.querySelector('[role=combobox]')?.getBoundingClientRect()
      return list && input && list.top>0 && list.left>0 && list.bottom<=innerHeight && list.right<=innerWidth &&
        list.width>=input.width && list.height>=100 && (list.top>=input.bottom || list.bottom<=input.top)
    })
    await combo.fill(lang==='zh'?'苹果':'Apple')
    await page.getByRole('option',{name:/苹果|Apple/}).waitFor()
    await combo.press('ArrowDown')
    await combo.press('Enter')
    await page.getByRole('listbox').waitFor({state:'hidden'})
    // Reka restores search text asynchronously after closing the popper.
    await page.waitForFunction(expected=>document.querySelector('[role=combobox]')?.value===expected, lang==='zh'?'苹果':'Apple')
    await combo.fill('zzzzqqq')
    await choices.getByText(/没有匹配项|No matches/).waitFor()
    await combo.press('Escape')
    await page.getByRole('listbox').waitFor({state:'hidden'})
    // Reka restores search text asynchronously after closing the popper.
    await page.waitForFunction(expected=>document.querySelector('[role=combobox]')?.value===expected, lang==='zh'?'苹果':'Apple')
    assert.deepEqual(await page.evaluate(()=>window.copies),[])
    for (const name of ['Combobox','Dialog','Accordion']) {
      await choose(name)
      await click('[data-copy-handoff]')
      await click('[data-component-usage]>summary')
      await click('[data-copy-code]')
      const [brief,code]=await page.evaluate(()=>window.copies.slice(-2))
      assert(brief.includes('reka-ui@2.12.0') && brief.includes('/demo/'+name+'/css/index.vue'))
      assert(!brief.includes('Changed preview') && !brief.includes('D:'+String.fromCharCode(92)))
      const filename=name+'Preview.vue'
      assert(code.replaceAll('\r\n','\n').startsWith(readFileSync(join(root,'apps/desktop/src/components/upstream',filename),'utf8').trim().replaceAll('\r\n','\n')))
      assert(code.includes('Copyright (c) 2023 UnoVue') && code.includes('Permission is hereby granted'))
      const {descriptor,errors:parseErrors}=parse(code,{filename})
      assert.deepEqual(parseErrors,[])
      compileScript(descriptor,{id:name})
      assert.deepEqual(compileTemplate({filename,id:name,source:descriptor.template.content}).errors,[])
      await widthOk()
      await click('[data-component-usage]>summary')
    }
    await click('[data-component-origin]>summary')
    const notices=await page.locator('[data-component-notices]').textContent()
    assert(notices.includes('UnoVue Contributors')&&notices.includes('Apache License')&&notices.includes('aria-hidden@'))
    await widthOk()
    await page.evaluate(()=>{window.deny=true})
    await click('[data-copy-handoff]')
    await page.locator('[data-component-handoff][open]').waitFor()
    await click('[data-library-panel=icons]')
    await click('[data-library-panel=design]')
    const source=page.locator('[data-design-source]')
    const category=page.locator('[data-design-category]')
    const search=page.locator('[data-design-search]')
    const entry='reka-ui-keyboard'
    await source.selectOption('reka-ui')
    await category.selectOption('reka-ui:interaction')
    await search.fill(entry)
    await page.locator('[data-design-entry="'+entry+'"]').click()
    const launch=page.locator('[data-open-combobox]')
    const back=page.locator('[data-upstream-back]')
    const isFocused=loc=>loc.evaluate(e=>e===document.activeElement)
    const linked=page.locator('[data-design-detail="'+entry+'"]')
    async function restored(){
      await linked.waitFor()
      assert.ok(await isFocused(launch))
      assert.deepEqual(await Promise.all([source.inputValue(),category.inputValue(),search.inputValue()]),
        ['reka-ui','reka-ui:interaction',entry])
      await widthOk()
    }
    await launch.press('Enter')
    await page.locator('[data-upstream-detail=Combobox]').waitFor()
    assert.equal(await page.locator('[data-hub-section=reka]').getAttribute('aria-pressed'),'true')
    const focused=await isFocused(combo)
    const hasBack=await back.isVisible()
    assert.equal(await combo.getAttribute('aria-expanded'),'false')
    await combo.click()
    await choices.waitFor()
    await page.keyboard.press('Escape')
    await choices.waitFor({state:'hidden'})
    assert.ok(await combo.isVisible(),'First Escape must only dismiss the list')
    await page.keyboard.press('Escape')
    assert.deepEqual({focused,hasBack,returned:await linked.isVisible()},
      {focused:true,hasBack:true,returned:true})
    await restored()
    await launch.click()
    await choose('Dialog')
    await open.click()
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.ok(await back.isVisible(),'A dialog owns its Escape')
    await back.click()
    await restored()
    await click('[data-library-panel=components]')
    await click('[data-hub-section=reka]')
    await page.locator('[data-upstream]').waitFor()
    assert.equal(await back.count(),0)
    await widthOk()
    await page.close()
  }
  assert.deepEqual(errors,[])
  console.log('PASS: live Reka behavior, keyboard, themes, mobile, handoff, code, provenance, blocked clipboard, guide link, no outbound requests.')
} finally {
  await browser?.close()
  if(server) await new Promise(resolve=>server.httpServer.close(resolve))
}
