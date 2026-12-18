// Use a temporary, offline browser profile with no app IPC and no system clipboard.
import assert from 'node:assert/strict'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { verifyPlayground, verifyMaterial } from './playground.mjs'

const root=resolve(import.meta.dirname,'../..')
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/opt/google/chrome/chrome'].find(p=>p&&existsSync(p))
assert(executablePath,'Use an installed browser; no download')
const errors=[]

function projectHost() {
  let index=0
  const project=()=>({id:String(index===3?2:index),name:'Demo '+index,target:'vue3',gate:'L2',revision:'r'+index,
    ready:true,pages:[{id:'home',title:'Home',route:'/'}]})
  window.__TAURI__={core:{invoke:async(name,args)=>{
    if(name==='desktop_status')return {project:project(),appVersion:'test',updates:'unconfigured'}
    if(name==='project_choose'){index++;return project()}
    if(name!=='project_review'||args.op!=='context')throw Error('Unexpected request '+name)
    const result={page:'home',rows:[],motion:'subtle'}
    if(!index)return result
    if(index===4){window.failed=true;throw Error('Unavailable')}
    return new Promise(resolve=>{
      window.reply=motion=>{delete window.reply;resolve({...result,motion})}
    })
  }}}
}

async function staticExamples(page) {
  const click=selector=>page.locator(selector).click()
  const toggle=page.locator('[data-motion-enable]')
  await page.locator('[data-motion-compare][data-playing=false]').waitFor()
  assert.ok(await toggle.isDisabled() && !await toggle.isChecked())
  assert.equal(await page.locator('[data-motion-compare] .thumb').evaluate(el=>getComputedStyle(el).transitionDuration),'0s')
  await click('[data-hub-section=widgets]')
  assert.equal(await page.locator('[data-widget] .playable[data-static=true]').count(),22)
  await click('[data-widget=ui-moments-actions-send] [data-open-widget]')
  const drawer=page.locator('[data-live-playground][open]')
  await drawer.waitFor()
  assert.ok(await drawer.locator('[data-static-toggle]').isDisabled())
  assert.ok(await drawer.locator('[data-static-toggle]').isChecked())
  assert.equal(await drawer.locator('[data-duration-ms]').getAttribute('data-duration-ms'),'0')
  await drawer.locator('.playable button').click()
  assert.equal(await drawer.locator('.playable').evaluate(el=>el.getAnimations({subtree:true}).length),0)
  await page.keyboard.press('Escape')
  await click('[data-hub-section=templates]')
  await click('[data-pilot=number]')
  assert.ok(await page.locator('[data-pilot-reduce]').isDisabled())
  await click('[data-target="100"]')
  assert.equal(await page.locator('[data-pilot-value]').innerText(),'100%')
  await click('[data-hub-section=motion]')
  assert.ok(await toggle.isDisabled())
}

async function projectPolicy(page) {
  await page.addInitScript(projectHost)
  await page.reload()
  async function openMotion() {
    await page.locator('[data-library-panel=components]').click()
    await page.locator('[data-hub-section=motion]').click()
  }
  await openMotion()
  const playing=page.locator('[data-motion-compare][data-playing=true]')
  const choose=page.locator('[data-choose-project]')
  await playing.waitFor()
  await choose.click()
  await page.waitForFunction(()=>!!window.reply)
  await openMotion()
  await staticExamples(page)
  await page.evaluate(()=>window.reply('none'))
  await staticExamples(page)
  await choose.click()
  await page.waitForFunction(()=>!!window.reply)
  await openMotion()
  assert.ok(await page.locator('[data-motion-enable]').isDisabled())
  await page.evaluate(()=>window.reply('expressive'))
  await playing.waitFor()
  // Same project, new revision: the mounted comparison must stop until policy resolves.
  await choose.click()
  await page.waitForFunction(()=>!!window.reply)
  assert.ok(await page.locator('[data-motion-enable]').isDisabled())
  await page.evaluate(()=>window.reply('subtle'))
  await playing.waitFor()
  await choose.click()
  await page.waitForFunction(()=>window.failed)
  await openMotion()
  await staticExamples(page)
}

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
    const compare=page.locator('[data-motion-compare]')
    const enable=compare.locator('[data-motion-enable]')
    const opacity=compare.locator('[data-motion-example=opacity] button')
    const scale=compare.locator('[data-motion-example=scale] button')
    const flip=compare.getByRole('switch')
    const thumb=flip.locator('.thumb')
    const duration=target=>target.evaluate(el=>getComputedStyle(el).transitionDuration)
    await click('[data-library-panel=components]')
    await page.locator('[data-widget-gallery]').waitFor()
    assert.equal(await page.locator('[data-hub-section=widgets]').getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('[data-library-panel=pilots],[data-library-panel=motion]').count(),0)
    await click('[data-hub-section=motion]')
    await compare.waitFor()
    await widthOk()
    assert.equal(await compare.locator('article').count(),3)
    assert.equal(await enable.isChecked(),width!==375)
    assert.equal(await compare.getAttribute('data-playing'),String(width!==375))
    assert.equal(await duration(thumb),width===375?'0s':'0.4s')
    if(width!==375) await enable.uncheck()
    assert.equal(await compare.getAttribute('data-playing'),'false')
    assert.equal(await compare.locator('[data-motion-brief]').count(),0)
    await flip.click()
    assert.equal(await flip.getAttribute('aria-checked'),'true')
    assert.equal(await duration(thumb),'0s')
    if(width===375) {
      assert(await enable.isDisabled())
      await page.emulateMedia({reducedMotion:'no-preference'})
    }
    await enable.check()
    await page.locator('[data-motion-compare][data-playing=true]').waitFor()
    await flip.focus()
    await page.keyboard.press('Space')
    assert.equal(await flip.getAttribute('aria-checked'),'false')
    assert.equal(await duration(thumb),'0.4s')
    await scale.focus()
    await page.keyboard.down('Space')
    assert.equal(await scale.getAttribute('data-held'),'true')
    assert.equal(await duration(scale),'0.08s')
    await page.keyboard.up('Space')
    assert.equal(await scale.getAttribute('data-held'),'false')
    assert.equal(await duration(scale),'0.18s')
    await scale.focus()
    await page.keyboard.down('Enter')
    await opacity.focus()
    await page.keyboard.up('Enter')
    assert.equal(await scale.getAttribute('data-held'),'false')
    await opacity.hover()
    await page.mouse.down()
    assert.equal(await opacity.getAttribute('data-held'),'true')
    assert.equal(await duration(opacity),'0.045s')
    await page.mouse.move(4,4)
    await page.mouse.up()
    assert.equal(await opacity.getAttribute('data-held'),'false')
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.locator('[data-motion-enable]:disabled').waitFor()
    assert.equal(await enable.isChecked(),false)
    assert.equal(await duration(thumb),'0s')
    assert.equal(await duration(scale),'0s')
    await page.emulateMedia({reducedMotion:'no-preference'})
    await page.locator('[data-motion-enable]:enabled').waitFor()
    assert.equal(await enable.isChecked(),false)
    for(const kind of ['scale','flip']) await compare.locator('[data-motion-example='+kind+'] [data-motion-choose]').check()
    const brief=await compare.locator('[data-motion-brief]').textContent()
    for(const id of ['animation-handbook-press-scale','animation-handbook-cancel-press','uiverse-galaxy-face-switch','mwg-motion','80ms / 180ms','400ms','MIT','/blob/']) assert(brief.includes(id),id)
    assert(!brief.includes('ui-moments-press-opacity'))
    assert.deepEqual(await page.evaluate(()=>window.copies),[])
    await click('[data-motion-copy]')
    assert.deepEqual(await page.evaluate(()=>window.copies),[brief])
    await page.evaluate(()=>{window.deny=true})
    await click('[data-motion-copy]')
    await compare.getByRole('status').filter({hasText:/手动|Select and copy/}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.copies),[brief])
    await widthOk()
    async function capture(name){
      const selected=process.env.UI_MANAGER_BINDING_EVIDENCE
      const folder=join(root,'target','quality','binding-r3')
      if(!selected||resolve(selected)!==folder||width!==375)return
      assert.equal(realpathSync(folder),join(realpathSync(root),'target','quality','binding-r3'))
      const path=join(folder,'library-'+lang+'-'+name+'.png')
      const prior=lstatSync(path,{throwIfNoEntry:false})
      assert.ok(!prior||(prior.isFile()&&prior.nlink===1))
      await page.screenshot({path,animations:'disabled'})
    }
    // Following related guidance is not a search. Keep both filters, the
    // query and result selection across multiple levels and Escape.
    await click('[data-library-panel=design]')
    const search=page.locator('[data-design-search]')
    const source=page.locator('[data-design-source]')
    const topic=page.locator('[data-design-category]')
    const detail=page.locator('[data-design-detail]')
    const entry=id=>page.locator('[data-design-entry="'+id+'"]')
    const link=id=>page.locator('[data-design-related="'+id+'"]')
    const focused=target=>target.evaluate(el=>el===document.activeElement)
    const filterValues=async()=>Promise.all([search.inputValue(),source.inputValue(),topic.inputValue()])
    const scene='uupm-scenario-7',grid='meta-astryx-dashboard',other='unslop-comparison'
    await source.selectOption('ui-ux-pro-max')
    await topic.selectOption('ui-ux-pro-max:scenario')
    await search.fill('dashboard')
    const expectedFilters=['dashboard','ui-ux-pro-max','ui-ux-pro-max:scenario']
    assert.deepEqual(await filterValues(),expectedFilters)
    const ids=()=>page.locator('[data-design-entry]').evaluateAll(list=>list.map(button=>button.dataset.designEntry))
    const matches=await ids()
    assert.ok(matches.includes(scene)&&matches.length>1)
    await entry(scene).click()
    await link(grid).focus()
    await page.keyboard.press('Enter')
    assert.equal(await detail.getAttribute('data-design-detail'),grid)
    await capture('related-reference')
    assert.deepEqual(await filterValues(),expectedFilters)
    await widthOk()
    await page.keyboard.press('Escape')
    assert.equal(await detail.getAttribute('data-design-detail'),scene)
    assert.ok(await focused(link(grid)))
    await link(other).click()
    await click('[data-related-back]')
    assert.ok(await focused(link(other)))
    await page.keyboard.press('Escape')
    assert.ok(await focused(entry(scene)))
    assert.deepEqual(await filterValues(),expectedFilters)
    assert.deepEqual(await ids(),matches)
    await source.selectOption('')
    await search.fill('meta-astryx-dashboard')
    await entry(grid).click()
    await link(scene).click()
    await link(other).click()
    await page.keyboard.press('Escape')
    assert.equal(await detail.getAttribute('data-design-detail'),scene)
    await page.keyboard.press('Escape')
    assert.equal(await detail.getAttribute('data-design-detail'),grid)
    assert.equal(await search.inputValue(),grid)
    await page.keyboard.press('Escape')
    assert.ok(await focused(entry(grid)))
    for(const [id,kind] of [['ui-moments-press-opacity','opacity'],['animation-handbook-press-scale','scale'],['uiverse-galaxy-face-switch','flip']]){
      await search.fill(id)
      await entry(id).click()
      const launch=page.locator('[data-open-motion]')
      await launch.focus()
      await page.keyboard.press('Enter')
      await compare.waitFor()
      const first=compare.locator('[data-motion-source]').first()
      if(kind==='flip')await capture('motion-linked')
      assert.equal(await first.getAttribute('data-motion-source'),id)
      assert.equal(await first.getAttribute('data-motion-example'),kind)
      assert.ok(await focused(first.locator('button')))
      assert.ok(await first.locator('button').evaluate(el=>{
        const box=el.getBoundingClientRect()
        return box.top>=0 && box.bottom<=innerHeight
      }))
      assert.equal(await enable.isChecked(),true)
      assert.equal(await compare.getAttribute('data-playing'),'true')
      assert.equal(await page.locator('[data-hub-section=motion]').getAttribute('aria-pressed'),'true')
      assert.equal(await compare.locator('[data-motion-choose]:checked').count(),0)
      assert.equal(await compare.locator('[data-motion-brief]').count(),0)
      assert.equal(await flip.getAttribute('aria-checked'),'false')
      assert.deepEqual(await page.evaluate(()=>window.copies),[brief])
      await widthOk()
      if(kind==='flip')await click('[data-motion-back]')
      else await page.keyboard.press('Escape')
      await launch.waitFor()
      assert.ok(await focused(launch))
      assert.equal(await detail.getAttribute('data-design-detail'),id)
      await page.keyboard.press('Escape')
      assert.ok(await focused(entry(id)))
    }
    // The regular tab must not inherit the previous deep link.
    await click('[data-library-panel=components]')
    await click('[data-hub-section=motion]')
    assert.equal(await compare.locator('[data-motion-source]').first().getAttribute('data-motion-example'),'opacity')
    assert.equal(await compare.locator('[data-motion-back]').count(),0)
    await widthOk()
    await page.evaluate(()=>{window.deny=false})
    await verifyPlayground(page)
    await verifyMaterial(page)
    await widthOk()
    if(lang==='en' && width===1160)await projectPolicy(page)
    await page.close()
  }
  assert.deepEqual(errors,[])
  console.log('PASS: upstream interaction previews, motion defaults, widgets and playground, keyboard, pointer, reduced motion, handoff, mobile, offline.')
} finally {
  await browser?.close()
  if(server) await new Promise(resolve=>server.httpServer.close(resolve))
}
