// Production renderer with a synthetic picker. Native filesystem checks are in
// project::discovery::acceptance, not simulated by this UI test.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {preview} from 'vite'
const configFile=join(import.meta.dirname,'../../apps/desktop/vite.config.mjs')
const executablePath=[
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(file=>file && existsSync(file))
assert(executablePath,'A local browser is required')
const round=process.env.UI_MANAGER_RENDERER_ROUND
const build=['discovery','baseline-ui'].includes(round) ? {outDir:join(import.meta.dirname,'../../target/polish',round,'dist')} : {}
function baseline(ids) {
  return ['.ui-manager/generated.json', ...['app-shell.layout.vue','icons-sprite.svg','icons.d.ts','motion.d.ts',
    'layout.css','tokens.css','transitions.css', ...ids.map(id=>id+'.layout.vue')].map(name=>'src/ui-gen/'+name)]
}
const server=await preview({configFile,build,preview:{host:'127.0.0.1',port:0}})
const origin='http://127.0.0.1:'+server.httpServer.address().port
let browser
try {
  browser=await chromium.launch({headless:true,executablePath})
  for(const width of [1160,375]){
    const page=await browser.newPage({viewport:{width,height:720}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(7000)
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue():route.abort())
    await page.addInitScript(files=>{
      const first={id:'a'.repeat(32),folder:'repo',kind:'vue3'}
      const other={id:'b'.repeat(32),folder:'repo/apps/customer-facing-dashboard',kind:'vue3'}
      const found=(items,reason='missing',truncated=false)=>({selection:'nested',items,reason,truncated})
      const answers=[
        found([first]),found([],'views',true),found([],'managed'),found([first]),found([first,other])
      ]
      let stale=true,chosen=null
      window.pickerEvents=[]
      window.__TAURI__={core:{invoke:async(name,args)=>{
        if(name==='desktop_status')return {project:chosen,appVersion:'fixture',updates:'unconfigured',usage:null}
        if(name==='desktop_set_locale'){if(!args||(args.locale!=='zh'&&args.locale!=='en'))throw Error('Invalid locale');return null}
        window.pickerEvents.push([name,args])
        if(name==='project_choose')return answers.shift()
        if(name==='project_pick'){
          if(args.id===null)return null
          if(stale){stale=false;throw Error('INVALID_SESSION')}
          if(args.id!==other.id)throw Error('Wrong project')
          return chosen={id:'chosen',revision:'r1',name:'Dashboard',target:'vue3',gate:'L1',ready:false,review:'review',
            pages:[{id:'home',title:'Home',route:'/'}],
            setup:{files:['.ui-manager.json','.ui-manager/lock.json',...files],pending:['src/App.vue'],inferredRoutes:true,
              bindings:[{id:'home',view:'src/App.vue',layout:'src/ui-gen/home.layout.vue',slot:'content'}]}}
        }
        throw Error('Unexpected command: '+name)
      }}}
    },baseline(['home']))
    await page.goto(origin+'/#/connect')
    const choose=page.locator('[data-choose-project]')
    const dialog=page.locator('[data-workspace-picker]')
    const options=dialog.locator('[data-project-candidate]')
    const reason=dialog.locator('[data-picker-reason]')
    const retry=dialog.locator('[data-picker-retry]')
    await choose.click()
    await dialog.waitFor()
    assert.equal(await options.count(),1)
    assert.match(await options.first().innerText(),/repo/)
    assert.deepEqual(await page.evaluate(()=>window.pickerEvents.map(([name])=>name)),['project_choose'])
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await page.locator('[data-project-cancelled]').waitFor()
    assert.deepEqual(await page.evaluate(()=>window.pickerEvents.at(-1)),['project_pick',{id:null}])
    await choose.click()
    await reason.filter({hasText:/src\/App.vue/}).waitFor()
    await dialog.locator('[data-scan-limited]').waitFor()
    await retry.click()
    await reason.filter({hasText:/lock.json/}).waitFor()
    await retry.click()
    await options.first().click()
    await reason.filter({hasText:/过期|expired/}).waitFor()
    await retry.click()
    await options.nth(1).waitFor()
    assert.equal(await options.count(),2)
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await options.nth(1).press('Enter')
    await page.locator('[data-project-state=setup] [data-project-setup]').waitFor()
    const events=await page.evaluate(()=>window.pickerEvents)
    assert.deepEqual(events.at(-1),['project_pick',{id:'b'.repeat(32)}])
    assert(!events.some(([name])=>name==='project_setup'))
    assert.deepEqual(errors,[])
    await page.close()
    console.log(width+'px: explicit candidate, cancel, retry, reason, scope limit, expired token and setup preview PASS')
  }
  for (const [width,lang] of [[1160,'zh'],[375,'en']]) {
    const page=await browser.newPage({viewport:{width,height:667},deviceScaleFactor:1.25})
    page.setDefaultTimeout(5000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue():route.abort())
    await page.addInitScript(({language,files})=>{
      localStorage.setItem('ui-manager:workbench:v1',JSON.stringify({lang:language,appearance:language==='zh'?'light':'dark'}))
      const manual={id:'f'.repeat(32),folder:'.',kind:'vue3',basis:'manual',framework:'vue3',entry:'src/billing/MonthlyInvoiceView.vue',pageCount:1}
      const child={id:'d'.repeat(32),folder:'apps/customer-services',kind:'vue3',basis:'pages',framework:'nuxt',entry:'app/pages/index.vue',pageCount:4,skippedPages:2}
      const router={id:'e'.repeat(32),folder:'products/sales',kind:'vue3',basis:'router',entry:'src/admin/QuarterlyDashboardPage.vue',pageCount:2}
      const found=(items,reason='views',truncated=false)=>({selection:'nested',items,reason,truncated})
      const answers=[found([],'entry'),found([],'components'),found([],'limit',true),
        found([manual]), found([{...manual,entry:'../other/OutsidePage.vue'}]),found([{id:'b'.repeat(32),kind:'managed',folder:'workspace'}]),
        found([child,router,{...manual,id:'a'.repeat(32),folder:'packages/tools',entry:'src/reports/'+'A'.repeat(60)+'View.vue'},manual],'views',true)]
      let selected={id:'read-only',name:'Current',ready:true,readOnly:true,target:'vue3',gate:'L1',revision:'prior',pages:[{id:'overview',title:'Current',route:'/'}]}
      window.pickerEvents=[]
      window.__TAURI__={core:{invoke:async(name,args)=>{
        if(name==='desktop_status')return {appVersion:'test',updates:'unconfigured',project:selected}
        if(name==='desktop_set_locale'){if(!args||(args.locale!=='zh'&&args.locale!=='en'))throw Error('Invalid locale');return null}
        window.pickerEvents.push([name,args])
        if(name==='project_choose')return answers.shift()
        if(name==='project_pick'){
          if(args.id===null)return null
          if(args.id==='b'.repeat(32))return selected={...selected,name:'Another',id:'other'}
          if(args.id!==manual.id)throw Error('Unexpected candidate')
          return selected={id:'selected-one',name:'Billing',ready:false,revision:'r2',target:'vue3',gate:'L1',review:'pending',
            pages:[{id:'monthly-invoice',title:'Monthly invoice',route:'/monthly-invoice'}],
            setup:{basis:'manual',skippedPages:3,entry:manual.entry,framework:'vue3',files:['.ui-manager.json','.ui-manager/lock.json',...files],
              pending:[manual.entry],inferredRoutes:true,bindings:[{id:'monthly-invoice',view:manual.entry,layout:'src/ui-gen/monthly-invoice.layout.vue',slot:'content'}]}}
        }
        if(name==='project_setup')throw Error('operation cancelled')
        throw Error('Unexpected operation '+name)
      }}}
    },{language:lang,files:baseline(['monthly-invoice'])})
    await page.goto(origin+'/#/library')
    const choose=page.locator('[data-choose-project]')
    const dialog=page.locator('[data-workspace-picker]')
    const next=dialog.locator('[data-picker-retry]')
    const options=dialog.locator('[data-project-candidate]')
    const reason=dialog.locator('[data-picker-reason]')
    await choose.press('Enter')
    await reason.filter({hasText:/静态|static/}).waitFor()
    assert.match(await dialog.locator('h2').innerText(),/Vue 3/)
    assert.equal(await options.count(),0)
    await next.press('Enter')
    await reason.filter({hasText:/组件|Components/}).waitFor()
    await next.press('Enter')
    await dialog.locator('[data-scan-limited]').filter({hasText:/3.*8/}).waitFor()
    await next.press('Enter')
    await options.first().waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.ok(await choose.evaluate(el=>document.activeElement===el))
    await choose.press('Enter')
    await page.waitForFunction(()=>window.pickerEvents.filter(([op])=>op==='project_choose').length===5&&!document.querySelector('[data-workspace-picker]').open)
    assert.equal(await options.count(),0)
    assert.ok(page.url().endsWith('#/library'))
    assert.equal(await choose.locator('strong').innerText(),'Current')
    await choose.press('Enter')
    await options.first().press('Enter')
    await choose.locator('strong').filter({hasText:'Another'}).waitFor()
    assert.ok(page.url().endsWith('#/library'))
    await choose.press('Enter')
    await options.nth(3).waitFor()
    assert.match(await options.nth(0).innerText(),/Nuxt.*4/)
    assert.match(await options.nth(0).locator('[data-skipped-pages]').innerText(),/2/)
    assert.match(await options.nth(1).innerText(),/静态路由|Static route/)
    assert.match(await options.nth(2).innerText(),/packages\/tools\/src\/reports/)
    assert.match(await options.nth(3).innerText(),/需你确认|verify manually/)
    assert.equal(await options.nth(3).locator('[data-candidate-entry]').textContent(),'src/billing/MonthlyInvoiceView.vue')
    assert.ok(await dialog.evaluate(d=>[d,d.querySelector('.uic-body'),...d.querySelectorAll('button')].every(el=>el.scrollWidth<=el.clientWidth+1)))
    const filter=dialog.locator('[data-picker-search]')
    await filter.fill('customer app/PAGES')
    assert.equal(await options.count(),1)
    assert.match(await options.first().innerText(),/Nuxt/)
    await filter.fill('src\\billing')
    assert.equal(await options.count(),1)
    assert.match(await options.first().innerText(),/MonthlyInvoice/)
    await filter.fill('absent-file.vue')
    await filter.press('Enter')
    assert.equal(await options.count(),0)
    assert.match(await dialog.locator('.candidate-filter').getByRole('status').innerText(),/没有匹配|No matching/)
    await dialog.locator('[data-picker-clear]').press('Enter')
    assert.equal(await options.count(),4)
    assert.ok(await filter.evaluate(el=>el===document.activeElement))
    await options.nth(2).focus()
    await page.keyboard.press('Tab')
    assert.ok(await options.nth(3).evaluate(el=>el===document.activeElement))
    await page.keyboard.press('Enter')
    await page.locator('[data-project-state=setup] [data-project-setup]').waitFor()
    assert.ok(page.url().endsWith('#/connect'))
    await page.waitForFunction(()=>document.activeElement?.tagName==='H1')
    assert.match(await page.locator('[data-setup-basis]').innerText(),/仅接入|Only the file/)
    assert.match(await page.locator('[data-skipped-pages]').innerText(),/3/)
    assert.match(await page.locator('.setup-review').innerText(),/src\/billing\/MonthlyInvoiceView\.vue/)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const events=await page.evaluate(()=>window.pickerEvents)
    assert(events.every(([name])=>['project_choose','project_pick'].includes(name)))
    assert.deepEqual(events.filter(([name])=>name==='project_pick').map(([,args])=>args),[{id:null},{id:'b'.repeat(32)},{id:'f'.repeat(32)}])
    await page.locator('[data-project-setup]').press('Enter')
    await page.locator('[data-project-cancelled]').waitFor()
    assert.ok(await page.locator('[data-project-state=setup] [data-project-setup]').isEnabled())
    assert.deepEqual(await page.evaluate(()=>window.pickerEvents.filter(([name])=>name==='project_setup')),
      [['project_setup',{projectId:'selected-one',review:'pending'}]])
    assert.deepEqual(errors,[])
    await page.close()
    console.log(width+'px '+lang+': manual entry, verified relative labels, limits, old selection, library handoff and keyboard focus PASS')
  }
  for(const [width,lang] of [[1160,'zh'],[375,'en']]) {
    const page=await browser.newPage({viewport:{width,height:720},deviceScaleFactor:1.25})
    page.setDefaultTimeout(6500)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
    const pages=Array.from({length:71},(_,i)=>({id:'area-'+i,title:'index',view:'app/pages/area-'+i+'/index.vue',route:'/area-'+i}))
    await page.addInitScript(({pages,files,lang})=>{
      localStorage.setItem('ui-manager:workbench:v1',JSON.stringify({lang,appearance:lang==='zh'?'light':'dark'}))
      const project={id:'imported',name:'Inventory',revision:'r1',target:'vue3',gate:'L1',ready:true,pages,
        bindingStatus:'unverified',bindingPending:pages.map(p=>p.view)}
      const state=window.baseline={events:[],mode:'ok',reason:'ok',project:null}
      window.__TAURI__={core:{async invoke(name,args={}){
        if(name==='desktop_set_locale'){if(!args||(args.locale!=='zh'&&args.locale!=='en'))throw Error('Invalid locale');return null}
        state.events.push([name,args])
        if(name==='desktop_status')return {project:state.project,appVersion:'test',updates:'unconfigured'}
        if(name==='project_choose')return state.project={...project,ready:false,review:'selected',setup:{framework:'nuxt',basis:'pages',
          bindings:pages,files:['.ui-manager.json','.ui-manager/lock.json',...files]}}
        if(args.projectId!==project.id)throw Error('Unscoped action')
        if(name==='project_setup' && args.review==='selected')return state.project=project
        if(name==='project_review' && args.op==='context')return {page:args.payload.pageId,rows:[['content']],notes:0,view:pages.find(v=>v.id===args.payload.pageId).view,complete:true}
        if(name==='workspace_doctor')return {kind:'doctor',checks:{layout:state.reason==='ok',project:true,lock:true,cli:true,writable:true},
          layoutDetail:{reason:state.reason,pageCount:71,matchedCount:state.reason==='ok'?78:0,expectedCount:78,examples:[]}}
        if(name==='preview_initial_layout'){
          if(state.mode==='conflict')throw Error('CONFLICT')
          return {revision:'b'.repeat(64),files:state.mode==='invalid'?['.ui-manager/generated.json','other.vue']:files}
        }
        if(name==='confirm_initial_layout' && args.revision==='b'.repeat(64)){
          if(state.mode==='cancel')throw Error('operation cancelled')
          if(state.mode==='stale')throw Error('STALE_REVISION')
          state.reason='ok'
          return state.project={...project,revision:'r2'}
        }
        throw Error('Unexpected command '+name)
      }}}
    },{pages,files:baseline(pages.map(p=>p.id)),lang})
    await page.goto(origin+'/#/connect')
    await page.locator('[data-choose-project]').press('Enter')
    const initial=page.locator('[data-project-setup]')
    const files=page.locator('[data-setup-files]')
    await initial.waitFor()
    assert.match(await page.locator('[data-setup-plan]').innerText(),/generated[.]json/)
    assert.equal(await files.locator('li').count(),81)
    assert.equal(await files.evaluate(el=>el.open),false)
    await files.locator('summary').press('Enter')
    assert.match(await files.innerText(),/src[/]ui-gen[/]area-70[.]layout[.]vue/)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await files.locator('summary').press('Enter')
    const calls=name=>page.evaluate(name=>window.baseline.events.filter(([cmd])=>cmd===name),name)
    assert.equal((await calls('project_setup')).length,0)
    await initial.press('Enter')
    await page.locator('dd.pass').nth(4).waitFor({state:'attached'})
    assert.deepEqual(await calls('project_setup'),[['project_setup',{projectId:'imported',review:'selected'}]])
    const action=page.locator('[data-initial-preview]')
    const dialog=page.locator('dialog[data-initial-review][open]')
    const status=page.locator('[data-initial-status]')
    const run=page.getByRole('button',{name:/重新诊断|Run again/})
    const mode=m=>page.evaluate(m=>window.baseline.mode=m,m)
    assert.equal(await action.count(),0)
    await page.evaluate(()=>window.baseline.reason='manifest-missing')
    await run.press('Enter')
    await action.waitFor()
    assert.equal((await calls('preview_initial_layout')).length,0)
    await action.press('Enter')
    await dialog.waitFor()
    assert.equal(await dialog.locator('li').count(),79)
    await dialog.locator('summary').press('Enter')
    assert.ok(await dialog.evaluate(el=>[el,el.querySelector('.uic-body')].every(n=>n.scrollWidth<=n.clientWidth+1)))
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.ok(await action.evaluate(el=>el===document.activeElement))
    assert.equal((await calls('confirm_initial_layout')).length,0)
    for(const m of ['invalid','conflict']){
      await mode(m)
      await action.click()
      await status.filter({hasText:m==='invalid'?/变化|changed/:/已有文件|Existing files/}).waitFor()
      assert.equal(await dialog.count(),0)
    }
    assert.equal((await calls('confirm_initial_layout')).length,0)
    for(const [m,pattern] of [['cancel',/取消|Cancelled/],['stale',/变化|changed/],['ok',/通过检查|created and verified/]]){
      await mode(m)
      await action.click()
      await dialog.locator('[data-initial-confirm]').press('Enter')
      await status.filter({hasText:pattern}).waitFor()
      assert.equal(await dialog.count(),0)
    }
    assert.deepEqual(await calls('confirm_initial_layout'),Array.from({length:3},()=>['confirm_initial_layout',{projectId:'imported',revision:'b'.repeat(64)}]))
    assert.equal(await action.count(),0)
    assert.equal(await page.locator('dd.pass').count(),5)
    await page.locator('.binding-note').filter({hasText:/已就绪|files are ready/}).waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.evaluate(()=>window.baseline.reason='files-changed')
    await run.press('Enter')
    await page.locator('dd.warn').waitFor()
    assert.equal(await action.count(),0)
    assert.deepEqual(errors,[])
    await page.close()
    console.log(width+'px '+lang+': first-time preview + 71-page baseline, cancel, conflict, stale, retry, post-check and slot separation PASS')
  }
}finally{
  await browser?.close()
  await server.close()
}
