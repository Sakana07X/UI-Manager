// Use a temporary, offline browser profile with no app IPC and no system clipboard.
import assert from 'node:assert/strict'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import vue from '@vitejs/plugin-vue'
import { verifyPlayground, verifyMaterial } from './playground.mjs'

const root=resolve(import.meta.dirname,'../..')
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/opt/google/chrome/chrome'].find(p=>p&&existsSync(p))
assert(executablePath,'Use an installed browser; no download')
const errors=[]

async function exportedSwitch(page,browser) {
  await page.locator('[data-motion-entry=animation-handbook-toggle-switch] [data-load-preset]').click()
  await page.locator('[data-copy-vue]').click()
  const source=await page.evaluate(()=>window.copies.at(-1))
  await page.keyboard.press('Escape')
  const files=new Map([
    ['Switch.vue',source],
    ['consumer.js',"import {createApp} from 'vue'; import Switch from 'Switch.vue'; createApp(Switch).mount('main')"],
  ])
  const {output}=await build({configFile:false,logLevel:'error',plugins:[vue(),{
    name:'exported-switch',
    resolveId(id){if(files.has(id))return id},
    load:id=>files.get(id),
  }],build:{write:false,cssCodeSplit:false,rolldownOptions:{input:'consumer.js',output:{format:'iife'}}}})
  const consumer=await browser.newPage({offline:true,reducedMotion:'no-preference'})
  consumer.on('pageerror',e=>errors.push(e.message))
  consumer.setDefaultTimeout(5000)
  await consumer.setContent('<main></main>')
  await consumer.addStyleTag({content:output.find(file=>file.fileName.endsWith('.css')).source})
  await consumer.addScriptTag({content:output.find(file=>file.type==='chunk').code})
  const demo=consumer.locator('[data-demo=switch][data-static=false]')
  const duration=()=>demo.locator('.track').evaluate(el=>getComputedStyle(el).transitionDuration)
  assert.equal(await duration(),'0.2s')
  await consumer.emulateMedia({reducedMotion:'reduce'})
  assert.equal(await duration(),'0s')
  await demo.getByRole('switch').click()
  assert.equal(await demo.getByRole('switch').getAttribute('aria-checked'),'true')
  assert.equal(await demo.evaluate(el=>el.getAnimations({subtree:true}).length),0)
  await consumer.close()
}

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
    if(index===5)return {page:'home',rows:[]}
    return new Promise(resolve=>{
      window.reply=motion=>{delete window.reply;resolve({...result,motion})}
    })
  }}}
}

async function staticExamples(page) {
  const click=selector=>page.locator(selector).click()
  await page.locator('[data-hub-section=widgets][aria-pressed=true]').waitFor()
  const widgets=page.locator('[data-widget] .playable')
  assert.equal(await widgets.count(),22)
  assert.equal(await page.locator('[data-widget] .playable[data-static=true]').count(),22)
  assert.ok(await widgets.evaluateAll(nodes=>nodes.every(el=>!el.getAnimations({subtree:true}).length)))
  await click('[data-motion-entry=animation-handbook-press-scale] [data-load-preset]')
  await page.locator('[data-live-playground] .playable[data-static=true]').waitFor()
  await click('[data-live-playground] .playable button')
  assert.equal(await page.locator('[data-live-playground] .playable').evaluate(el=>el.getAnimations({subtree:true}).length),0)
  await page.keyboard.press('Escape')
  await click('[data-widget=ui-moments-actions-send] [data-open-widget]')
  const drawer=page.locator('[data-live-playground][open]')
  await drawer.waitFor()
  assert.ok(await drawer.locator('[data-static-toggle]').isDisabled())
  assert.ok(await drawer.locator('[data-static-toggle]').isChecked())
  assert.equal(await drawer.locator('[data-duration-ms]').getAttribute('data-duration-ms'),'0')
  await drawer.locator('.playable button').click()
  assert.equal(await drawer.locator('.playable').evaluate(el=>el.getAnimations({subtree:true}).length),0)
  await page.keyboard.press('Escape')
  await click('[data-hub-section=reka]')
  await click('[data-upstream-group=patterns]')
  await click('[data-pilot-row=library]')
  await page.locator('[data-pilot-detail=library]').waitFor()
  assert.equal(await page.locator('[data-component-preview]').evaluate(el=>el.getAnimations({subtree:true}).length),0)
  await click('[data-hub-section=widgets]')
  assert.equal(await page.locator('[data-widget] .playable[data-static=true]').count(),22)
}

async function projectPolicy(page) {
  await page.addInitScript(projectHost)
  await page.reload()
  async function openMotion() {
    await page.locator('[data-library-panel=components]').click()
    await page.locator('[data-hub-section=widgets]').click()
  }
  await openMotion()
  const playing=page.locator('[data-widget] .playable[data-static=false]').first()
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
  assert.equal(await page.locator('[data-widget] .playable[data-static=true]').count(),22)
  await page.evaluate(()=>window.reply('expressive'))
  await playing.waitFor()
  // Same project, new revision: the mounted gallery must stop until policy resolves.
  await choose.click()
  await page.waitForFunction(()=>!!window.reply)
  assert.equal(await page.locator('[data-widget] .playable[data-static=true]').count(),22)
  await page.evaluate(()=>window.reply('subtle'))
  await playing.waitFor()
  await choose.click()
  await page.waitForFunction(()=>window.failed)
  await openMotion()
  await staticExamples(page)
  await choose.click()
  await openMotion()
  await staticExamples(page)
}

{
  await using cleanup=new AsyncDisposableStack()
  const server=await preview({configFile:false,build:{outDir:join(root,'apps/desktop/dist')},preview:{host:'127.0.0.1',port:0,open:false}})
  cleanup.defer(()=>new Promise(resolve=>server.httpServer.close(resolve)))
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  const browser=await chromium.launch({headless:true,executablePath})
  cleanup.defer(()=>browser.close())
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
    await click('[data-library-panel=components]')
    await page.locator('[data-upstream]').waitFor()
    assert.deepEqual(await page.locator('[data-hub-section]').evaluateAll(nodes=>nodes.map(n=>n.dataset.hubSection)),['reka','widgets'])
    assert.equal(await page.locator('[data-hub-section=reka]').getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('[data-library-panel=pilots],[data-library-panel=motion]').count(),0)
    await click('[data-hub-section=widgets]')
    if(lang==='zh' && width===1160)await exportedSwitch(page,browser)
    const samples=page.locator('[data-widget] .playable')
    assert.equal(await samples.count(),22)
    assert.equal(await page.locator('[data-motion-entry]').count(),48)
    assert.equal(await page.locator('[data-widget] .playable[data-static=true]').count(),width===375?22:0)
    const idsOnPage=await page.locator('[data-motion-entry],[data-widget]').evaluateAll(nodes=>
      nodes.map(n=>n.dataset.motionEntry??n.dataset.widget))
    assert.equal(new Set(idsOnPage).size,70)
    assert.ok(idsOnPage.includes('scrolltide-skill-stall'))
    const face=page.locator('[data-demo=face-switch] input')
    await face.press('Space')
    assert.ok(await face.isChecked())
    const track=page.locator('[data-demo=face-switch] .slider-card')
    assert.equal(await track.evaluate(el=>getComputedStyle(el).transitionDuration),width===375?'0s':'0.4s')
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.locator('[data-widget] .playable[data-static=false]').first().waitFor({state:'detached'})
    assert.ok(await samples.evaluateAll(nodes=>nodes.every(el=>el.getAnimations({subtree:true}).length===0)))
    await page.emulateMedia({reducedMotion:'no-preference'})
    await page.locator('[data-widget] .playable[data-static=false]').first().waitFor()
    assert.ok(await page.locator('[data-demo=cold-ape]').evaluate(el=>el.getAnimations({subtree:true}).length>0))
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
    async function linkedMotion(id,kind){
      await search.fill(id)
      await entry(id).click()
      const launch=page.locator('[data-open-motion]')
      await launch.focus()
      await page.keyboard.press('Enter')
      const isRecipe=kind==='scale'
      const linked=page.locator('[data-linked]')
      await linked.waitFor()
      if(kind==='flip')await capture('motion-linked')
      assert.equal(await linked.getAttribute(isRecipe?'data-motion-entry':'data-widget'),id)
      const tune=linked.locator(isRecipe?'[data-load-preset]':'[data-open-widget]')
      assert.ok(await focused(tune))
      assert.ok(await tune.evaluate(el=>{
        const box=el.getBoundingClientRect()
        return box.top>=0 && box.bottom<=innerHeight
      }))
      assert.equal(await page.locator('[data-hub-section=widgets]').getAttribute('aria-pressed'),'true')
      await tune.press('Enter')
      const demo={flip:'face-switch',opacity:'press-opacity',scale:'press'}[kind]
      await page.locator('[data-live-playground] [data-demo='+demo+']').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-live-playground]').waitFor({state:'detached'})
      assert.ok(await focused(tune))
      await widthOk()
      if(kind==='flip')await click('[data-motion-back]')
      else await page.keyboard.press('Escape')
      await launch.waitFor()
      assert.ok(await focused(launch))
      assert.equal(await detail.getAttribute('data-design-detail'),id)
      await page.keyboard.press('Escape')
      assert.ok(await focused(entry(id)))
    }
    for(const pair of [['ui-moments-press-opacity','opacity'],['animation-handbook-press-scale','scale'],['uiverse-galaxy-face-switch','flip']])await linkedMotion(...pair)
    await click('[data-library-panel=components]')
    await click('[data-hub-section=widgets]')
    assert.equal(await page.locator('[data-motion-back]').count(),0)
    await widthOk()
    await verifyPlayground(page)
    await verifyMaterial(page)
    await widthOk()
    if(lang==='en' && width===1160)await projectPolicy(page)
    await page.close()
  }
  assert.deepEqual(errors,[])
  console.log('PASS: upstream interaction previews, motion defaults, widgets and playground, keyboard, pointer, reduced motion, handoff, mobile, offline.')
}
