import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {preview} from 'vite'
import {root,fixture,attachProject,read} from './workbench.fixture.mjs'
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe')].find(path=>path&&existsSync(path))
assert(executablePath,'Use an installed browser')
const entries=read(join(root,'packages/design-knowledge/extended.json')).entries.filter(entry=>entry.palette)
let cleanup,server,browser
const isolated=fixture({after(fn){cleanup=fn}})
const errors=[],previews=[]
async function attach(page) {
  page.setDefaultTimeout(12000)
  page.on('pageerror',error=>errors.push(error.message))
  const {events}=await attachProject(page,isolated)
  await page.exposeBinding('synthesize',({frame},input)=>{
    assert.equal(frame,page.mainFrame())
    const result=isolated.run('synthesize',input)
    previews.push(result)
    return result
  })
  await page.addInitScript(()=>{
    const invoke=window.__TAURI__.core.invoke
    window.__TAURI__.core.invoke=async(cmd,args)=>{
      if(args?.op==='studio synthesize')return window.synthesize(args.payload)
      if(args?.op==='studio save'&&window.cancelSave)throw Error('operation cancelled')
      return invoke(cmd,args)
    }
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
      if(window.manual)throw Error('Clipboard unavailable')
      window.copied=text
    }}})
  })
  return events
}
async function offline(browser,origin) {
  const page=await browser.newPage({viewport:{width:375,height:812}})
  page.setDefaultTimeout(7000)
  await page.addInitScript(()=>{
    delete HTMLDialogElement.prototype.closedBy
    localStorage.setItem('ui-manager:workbench:v1',JSON.stringify({lang:'en'}))
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('Unavailable')}}})
  })
  await page.goto(origin+'/#/library')
  await page.locator('[data-library-panel=visuals]').click()
  await page.getByRole('button',{name:'Copy offline synthesis command'}).first().click()
  const command=await page.locator('[data-palette] pre').innerText()
  assert(command.startsWith('ui-manager palette synthesize'))
  for(const value of Object.values(entries[0].palette.values))assert(command.includes(value))
  const key='ui-manager:design-kit:v1:global'
  const item={kind:'style',id:'test',sourceId:'source',sourceName:'Source',title:{zh:'标题',en:'Title'}}
  const paths=['doc,/Users/demo/private.txt','doc；/home/demo/private','doc%2C%2FUsers%2Fdemo%2Fprivate.txt',
    'doc%EF%BC%9B/home/demo/private','doc,C:/private','doc%2CC%3A%5Cprivate','doc,%5C%5Cserver%5Cprivate']
  for(const unsafe of [{snippet:'../secret'},{url:'https://example.org/%2e%2e/private'},{id:'\\private'},{id:'\ud800'},
    ...paths.map(path=>({url:'https://example.org/'+path}))]){
    await page.evaluate(([key,value])=>localStorage.setItem(key,value),[key,JSON.stringify([{...item,...unsafe}])])
    await page.reload()
    assert.match(await page.locator('[data-kit-trigger]').innerText(),/0/,unsafe.url)
  }
  const url='https://github.com/org/repo/blob/ref/src/users/demo.vue'
  const full=Array.from({length:24},(_,i)=>({...item,id:'test-'+i,url}))
  await page.evaluate(([key,value])=>localStorage.setItem(key,value),[key,JSON.stringify(full)])
  await page.reload()
  await fullKit(page,url); await cachedPlayground(page)
  await page.close()
}
async function cachedPlayground(page) {
  const modal=page.locator('dialog:modal[data-live-playground]'),open=page.locator('[data-open-material]')
  await page.locator('[data-visual-detail=uupm-style-brutalism]').click(); await open.click()
  await modal.locator('[data-variant=brutalism] .specimen').waitFor()
  assert.equal(await modal.locator('[data-blur]').count(),0)
  assert.equal(await modal.locator('[data-border],[data-shadow],[data-density]').count(),3)
  await page.evaluate(()=>location.hash='/settings'); await page.locator('[data-view=settings]').waitFor()
  assert.equal(await page.locator('[data-live-playground][open]').count(),0)
  await page.goBack(); await open.waitFor(); assert.equal(await page.locator('[data-live-playground]').count(),0)
  await open.click(); await modal.waitFor()
  assert.equal(await modal.getAttribute('closedby'),null)
  const {x,y,width}=await modal.boundingBox()
  assert.ok(width>=720 && Math.abs(2*x+width-page.viewportSize().width)<2)
  await page.mouse.click(x+0.5,y+48)
  await page.mouse.move(x+12,y+12); await page.mouse.down(); await page.mouse.move(2,2); await page.mouse.up()
  assert.ok(await modal.isVisible())
  await page.mouse.click(2,2); await modal.waitFor({state:'detached'})
  assert.ok(await open.evaluate(el=>el===document.activeElement))
}
async function fullKit(page,url) {
  const trigger=page.locator('[data-kit-trigger]'),notice=page.locator('.notice')
  assert.match(await trigger.innerText(),/24/)
  await trigger.click(); await page.locator('[data-kit-copy]').click()
  assert.ok((await page.locator('[data-kit-drawer] pre').innerText()).includes(url))
  await page.keyboard.press('Escape')
  await page.locator('[data-library-panel=visuals]').click(); await page.locator('[data-visual-tab=materials]').click()
  const card=page.locator('[data-material]').first()
  await card.locator('[data-kit-toggle]').click()
  assert.match(await notice.innerText(),/Kit full/)
  const first=await notice.elementHandle()
  await card.locator('[data-material-playground]').click()
  const drawer=page.locator('[data-live-playground][open]')
  await drawer.locator('.notice').waitFor()
  assert.ok(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await drawer.locator('[data-toggle-kit]').click()
  assert.match(await drawer.locator('.notice').innerText(),/Kit full/)
  assert.equal(await first.evaluate(el=>el.isConnected),false)
  await drawer.locator('.notice button').click(); await notice.waitFor({state:'detached'})
  await page.setViewportSize({width:1280,height:800})
  await drawer.locator('[data-toggle-kit]').click()
  const box=await drawer.boundingBox(),hint=await notice.boundingBox()
  assert.ok(hint.x>=box.x && hint.x+hint.width<=box.x+box.width)
  await page.keyboard.press('Escape'); await page.locator('body > .notice button').click()
  assert.match(await trigger.innerText(),/24/)
}
async function galleries(page) {
  const modes=page.locator('[data-library-panel]')
  await modes.first().waitFor()
  assert.deepEqual(await modes.evaluateAll(list=>list.map(el=>el.dataset.libraryPanel)),['components','visuals','icons','design'])
  assert.equal(await modes.first().getAttribute('aria-pressed'),'true')
  await page.locator('[data-library-panel=visuals]').click(); await page.locator('[data-visual-tab=materials]').click()
  assert.deepEqual(await page.locator('[data-visual-tab]').allInnerTexts(),['配色与风格 · 25','页面骨架 · 47','材质与风格 · 24'])
  const groups=page.locator('[data-material-group]')
  await groups.first().waitFor()
  assert.deepEqual(await groups.evaluateAll(list=>list.map(el=>el.dataset.materialGroup)),['liquid','frost','swiss','flat','oled','bold','data'])
  const materials=read(join(root,'packages/design-knowledge/extended.json')).entries.filter(e=>['material','style'].includes(e.kind))
  assert.deepEqual(await groups.locator('[data-material]').evaluateAll(list=>list.map(el=>el.dataset.material).sort()),materials.map(e=>e.id).sort())
  assert.equal(await groups.locator('details:not([open])').count(),2)
  for(const [kind,source,count] of [['liquid','bilal-liquid-glass',7],['frost','glisse',6]]) {
    const group=page.locator('[data-material-group='+kind+']')
    assert.equal(await group.locator('[data-material^="'+source+'-"]').count(),count)
    assert.equal(await group.locator('.scene .surface').count(),2)
    await group.locator('.sample [data-material-playground]').click()
    const modal=page.locator('dialog:modal[data-kind=material]')
    await modal.locator('[data-blur]').waitFor()
    assert.ok(await modal.locator('.poster svg').isVisible())
    const {x,width}=await modal.boundingBox()
    assert.ok(width>=720 && Math.abs(2*x+width-page.viewportSize().width)<2)
    await page.keyboard.press('Escape')
  }
  await tuneStyles(page,groups)
  await page.locator('[data-visual-tab=wireframes]').click(); await wireframes(page)
}
async function tuneStyles(page,groups) {
  const modal=page.locator('dialog:modal[data-kind=material]')
  for(const id of ['brutalism','minimalism-and-swiss-style','dark-mode-oled','flat-design','data-dense-dashboard','ai-native-ui',
    'vibrant-and-block-based','micro-interactions','motion-driven','accessible-and-ethical']){
    const trigger=page.locator('[data-material-playground=uupm-style-'+id+']')
    await trigger.click()
    await modal.locator('[data-variant='+id+']').waitFor()
    assert.doesNotMatch(await modal.innerText(),/玻璃|模糊|实色/)
    assert.equal(await modal.locator('[data-blur]').count(),0)
    for(const key of ['border','shadow'])await modal.locator('[data-'+key+']').press('End')
    await modal.locator('[data-density] button').first().click()
    await modal.locator('[data-copy-css]').click()
    assert.match(await page.evaluate(()=>window.copied),/--border: 8px; --shadow: 20px; --density: 12px/)
    assert.deepEqual(await modal.locator('.specimen').evaluate(el=>{
      const s=getComputedStyle(el)
      return [s.borderWidth,s.padding,s.getPropertyValue('--shadow')]
    }),['8px','12px','20px'])
    await page.mouse.click(2,2); await modal.waitFor({state:'hidden'})
    assert.ok(await trigger.evaluate(el=>el===document.activeElement))
  }
  await groups.first().locator('summary').click()
  await groups.first().locator('details [data-material-playground]').first().click()
  for(const key of ['blur','radius','opacity','highlight']) {
    const input=modal.locator('[data-'+key+']')
    await input.press('End')
    assert.equal(await input.inputValue(),['opacity','highlight'].includes(key)?'100':'32')
  }
  const toggle=modal.locator('[data-toggle-kit]'),toast=modal.locator('[data-kit-toast] li')
  await toggle.click()
  assert.match(await toast.innerText(),/已加入项目灵感清单/)
  assert.equal(await toast.evaluate(el=>el.getAnimations().length),0)
  await toggle.click()
  assert.match(await toast.innerText(),/已从项目灵感清单移除/)
  await page.keyboard.press('Escape')
  assert.match(await page.locator('[data-kit-trigger]').innerText(),/0/)
}
async function wireframes(page) {
  const cards=page.locator('[data-wireframe]')
  await cards.first().waitFor()
  assert.equal(await page.locator('.visuals select').count(),0)
  const grids=await cards.evaluateAll(list=>list.map(card=>!!card.querySelector('[data-grid]')))
  assert.ok(grids[0] && grids.includes(false))
  assert.deepEqual(grids,[...grids].sort().reverse())
  await page.locator('[data-wire-kind=flow]').click()
  assert.equal(await cards.locator('[data-grid]').count(),0)
  const patterns=await cards.evaluateAll(list=>list.map(card=>new Set([...card.querySelectorAll('svg path')].map(p=>p.getAttribute('d'))).size))
  assert.ok(patterns.length && patterns.every(count=>count>=2))
  await page.locator('[data-wire-source=meta-astryx]').click()
  await page.locator('[data-wire-search]').fill('周趋势')
  assert.equal(await cards.count(),1)
  await cards.locator('[data-visual-detail]').click()
  assert.equal(await page.locator('[data-design-sub=catalog]').getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('[data-design-detail]').getAttribute('data-design-detail'),'meta-astryx-dashboard')
  await page.locator('[data-library-panel=visuals]').click()
}
async function kit(page) {
  const toggle=page.locator('[data-palette] [data-kit-toggle]').first(),toast=page.locator('[data-kit-toast] li')
  await toggle.click()
  assert.match(await toast.innerText(),/已加入项目灵感清单（当前 1 项）/)
  await toast.locator('button').click(); await toast.waitFor({state:'hidden'})
  await toggle.click()
  assert.match(await toast.innerText(),/已从项目灵感清单移除/)
  await toast.waitFor({state:'hidden',timeout:4000})
  await toggle.click(); await page.locator('[data-kit-trigger]').click()
  const select=page.locator('[data-kit-target]'),copy=page.locator('[data-kit-copy-exec]')
  assert.equal(await select.inputValue(),'vue3')
  for(const [value,terms] of Object.entries({
    vue3:['ui-manager context','ui-manager compose','ui-manager build','@ui-manager/components'],
    html:['HTML','tokens.css','--framework web','ui-manager palette synthesize'],
    'web-generic':['--ui-*','--framework css','--framework web','palette synthesize','React','Svelte','planned'],
  })){
    await select.selectOption(value); await copy.click()
    const text=await page.evaluate(()=>window.copied)
    for(const term of terms)assert(text.includes(term),term)
    assert(!text.includes(isolated.workspace))
  }
  await page.evaluate(()=>window.manual=true); await copy.click()
  await page.locator('[data-kit-drawer] pre').waitFor()
  await select.selectOption('vue3')
  assert.equal(await page.locator('[data-kit-drawer] pre').count(),0)
  await page.keyboard.press('Escape')
}
async function edit(page) {
  const dialog=page.locator('.workshop[open]'),name=dialog.locator('.extra input').first()
  await page.locator('.synthesize').first().click()
  await dialog.locator('.scale').waitFor()
  assert.equal(await dialog.locator('option').count(),25)
  const {primary,secondary,accent,background,foreground}=entries[0].palette.values
  const inputs=dialog.locator('.seed input:not([type=color])')
  assert.deepEqual(await inputs.evaluateAll(list=>list.map(input=>input.value)),[primary,secondary,accent,background,foreground])
  await dialog.locator('select').selectOption({index:1})
  assert.equal(await inputs.first().inputValue(),entries[1].palette.values.primary)
  await inputs.first().fill('#BAD'); await dialog.locator('[role=alert]').waitFor()
  await inputs.first().fill('#1345AF')
  await dialog.getByRole('button',{name:/添加扩展色槽/}).click()
  for(const invalid of ['brand','spring-xl','1bad']){
    await name.fill(invalid); await dialog.locator('[role=alert]').waitFor()
    assert(await dialog.locator('footer button').isDisabled())
  }
  await name.fill('chart')
  await dialog.getByRole('button',{name:/添加扩展色槽/}).click()
  await dialog.locator('.extra input').nth(3).fill('chart')
  await dialog.locator('[role=alert]').waitFor()
  await dialog.locator('.extra button').last().click()
  await dialog.locator('.extra label input').first().fill('#123456')
  await dialog.locator('.extra label input').last().fill('#ABCDEF')
  await dialog.locator('article').last().getByText('#ABCDEF').waitFor()
  const {palette,scale,wcagVerified}=previews.at(-1)
  assert(wcagVerified); assert.equal(scale.length,11)
  for(const mode of ['light','dark'])assert.equal(Object.keys(palette.modes[mode]).length,22)
  return palette
}
async function sync(page,palette,events) {
  const save=page.locator('.workshop footer button'),before=isolated.digest()
  await page.evaluate(()=>window.cancelSave=true); await save.click()
  await page.locator('.workshop [role=alert]').getByText(/取消/).waitFor()
  assert.deepEqual(isolated.digest(),before)
  await page.evaluate(()=>window.cancelSave=false); await save.click()
  await page.locator('.workshop[open]').waitFor({state:'hidden'})
  assert.equal(await page.locator('[data-palette-options] input:checked').first().inputValue(),palette.id)
  await page.getByRole('button',{name:'OKLCH 配色合成'}).click()
  await page.locator('.workshop fieldset > label input').fill(palette.id)
  await page.locator('.workshop [role=alert]').getByText(/已存在/).waitFor()
  assert(await save.isDisabled())
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'审阅差异',exact:true}).click()
  await page.getByRole('button',{name:'确认同步',exact:true}).click()
  await page.locator('.studio-dialog[open]').waitFor({state:'hidden'})
  assert.deepEqual(events.filter(([,op])=>['studio save','studio preview','studio apply'].includes(op)).map(([,op])=>op),
    ['studio save','studio preview','studio apply'])
  const css=readFileSync(join(isolated.workspace,'src/ui-gen/tokens.css'),'utf8')
  for(const mode of ['light','dark']){
    assert(css.includes('--ui-chart: '+palette.extras[mode].chart+';'))
    assert(css.includes('--ui-brand: '+palette.modes[mode].brand+';'))
  }
}
try {
  server=await preview({configFile:false,build:{outDir:join(root,'apps/desktop/dist')},preview:{host:'127.0.0.1',port:0,open:false,cors:false}})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({executablePath,headless:true})
  const page=await browser.newPage({reducedMotion:'reduce'})
  const events=await attach(page)
  await page.goto(origin+'/#/library'); await galleries(page)
  await page.locator('.synthesize').first().waitFor()
  assert.equal(await page.locator('.synthesize').count(),25)
  assert.match(await page.locator('[data-palette]').first().innerText(),/正文 \/ 背景 13\.98:1/)
  assert.equal(await page.locator('[data-palette] a:not(.synthesize)').count(),0)
  await offline(browser,origin)
  await kit(page)
  await sync(page,await edit(page),events)
  assert.deepEqual(errors,[])
  console.log('PASS playground routes, backdrop fallback, offline commands, kit targets, seed editing, approval cancellation, palette sync and paired tokens')
} finally {
  await browser?.close(); await server?.close()
  cleanup()
}
