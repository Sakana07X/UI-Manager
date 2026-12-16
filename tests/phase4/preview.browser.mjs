// Preview IPC and desktop history are simulated. Live selection uses the Vite adapter.
// Page context, open notes and page-level annotations use a disposable real project.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {createServer,preview} from 'vite'
import vue from '@vitejs/plugin-vue'
import {uiManagerPreview} from '@ui-manager/target-vue3/preview'
import {root,rendererBuild,fixture,attachProject} from './workbench.fixture.mjs'
import {evidenceDir} from './binding-batch.browser.mjs'

let cleanup,server,browser
const isolated=fixture({after(fn){cleanup=fn}})
const original=isolated.digest()
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe')].find(path=>path&&existsSync(path))
const errors=[]
async function previewBridge(page,live,port,events){
  const origin='http://127.0.0.1:'+port
  const info=async()=> (await fetch(origin+'/__ui-manager/preview')).json()
  const client='1234567890abcdef'.repeat(2)
  await page.exposeFunction('previewBridge',async({op,projectId,payload})=>{
    assert.equal(projectId,'project-session')
    events.push(op)
    if(op==='connect'){
      assert.equal(payload.port,port)
      return {status:'connected',previewId:'local-session',port,pages:(await info()).pages}
    }
    assert.equal(payload.previewId,'local-session')
    if(op==='close'){
      await live.close()
      return {status:'closed'}
    }
    if(op==='open'){
      assert.equal(payload.pageId,'library')
      await live.goto(origin+'/?ui-preview-client='+client+'#/library')
      return {status:'loaded',pageId:'library'}
    }
    assert.equal(op,'read')
    const {selection}=await info()
    if(selection)assert.equal(selection.client,client)
    return {status:selection?'mounted':'loaded',pageId:'library',selection}
  })
  await page.evaluate(()=>{
    const invoke=window.__TAURI__.core.invoke
    window.test.reads=0
    window.__TAURI__.core.invoke=async(name,args)=>{
      if(name!=='project_preview')return invoke(name,args)
      const result=await window.previewBridge(args)
      if(args.op==='read')window.test.reads++
      return result
    }
  })
}

async function selectLiveBlock(page,live,port,events){
  const mode=name=>page.locator('[data-workbench-mode='+name+']')
  await page.locator('[data-review-page]').selectOption('library')
  await page.locator('[data-preview-port]').fill(String(port))
  await page.locator('[data-preview-connect]').click()
  await page.locator('[data-preview-open]').click()
  await page.locator('[data-preview-status]').filter({hasText:'已确认页面挂载'}).waitFor()
  await mode('edit').click()
  await page.locator('[data-workbench-live]').filter({hasText:'127.0.0.1:'+port}).waitFor()
  await page.locator('[data-preview-disconnect]').waitFor()
  await live.locator('[data-slot=library-header] h1').click()
  const row=page.locator('[data-edit-block=library-header]')
  await row.locator('summary:focus').waitFor()
  assert.ok(await row.evaluate(item=>item.open))
  assert.equal(await page.locator('[data-canvas-block=library-header]').getAttribute('aria-pressed'),'true')
  await page.locator('[data-canvas-block=knowledge-library]').click()
  await page.waitForFunction(count=>window.test.reads>count,await page.evaluate(()=>window.test.reads))
  assert.equal(await page.locator('[data-canvas-block=knowledge-library]').getAttribute('aria-pressed'),'true')
  await mode('review').click()
  await page.locator('[data-preview-status]').filter({hasText:'已确认页面挂载'}).waitFor()
  assert.equal(await page.locator('[data-review-page]').inputValue(),'library')
  assert.deepEqual(events.filter(op=>op!=='read'),['connect','open'])
  const storage=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
  assert.ok(!storage.includes(String(port)) && !storage.includes('local-session') && !storage.includes(JSON.stringify(isolated.workspace)))
  await page.locator('[data-preview-disconnect]').click()
  await page.locator('[data-preview-port]').waitFor()
  assert.deepEqual(events.filter(op=>op!=='read'),['connect','open','close'])
  assert.ok(live.isClosed())
}

async function sharedPreview(page){
  const live=await browser.newPage()
  const vite=await createServer({root:isolated.workspace,configFile:false,envFile:false,logLevel:'error',
    cacheDir:join(isolated.home,'vite'),plugins:[uiManagerPreview({routing:'hash'}),vue()],
    resolve:{alias:{
      '../../../../packages/design-knowledge/extended.json':join(root,'packages/design-knowledge/extended.json'),
      '../../../../../packages/design-knowledge/extensions/reka-ui/LICENSE.txt?raw':join(root,'packages/design-knowledge/extensions/reka-ui/LICENSE.txt')+'?raw',
    }},
    server:{host:'127.0.0.1',port:0,cors:false,watch:null,ws:false,hmr:false}})
  try{
    await vite.listen()
    const {port}=vite.httpServer.address()
    const events=[]
    await page.locator('#primary-rail a[href$="/studio"]').click()
    await page.locator('[data-workbench-mode=review]').click()
    await previewBridge(page,live,port,events)
    await selectLiveBlock(page,live,port,events)
  }finally{
    await live.close()
    await vite.close()
  }
}

try{
  server=await preview({configFile:false,build:{outDir:rendererBuild.outDir??join(root,'apps/desktop/dist')},
    preview:{host:'127.0.0.1',port:0,open:false}})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({headless:true,executablePath})
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:375,height:667},serviceWorkers:'block'})
  page.setDefaultTimeout(10000)
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===origin)return route.continue()
    errors.push('Unexpected network access')
    return route.abort()
  })
  // Mixed workspace: the imported page is source-bound and has no pending build entries.
  // That does not make it an adapter-backed page. Ordinary pages remain eligible.
  const {project}=await attachProject(page,isolated)
  Object.assign(project.pages.find(p=>p.id==='review'),{imported:true,view:'app/pages/review.vue'})
  project.bindingPending=[]
  project.bindingStatus='confirmed'
  const el=name=>page.locator('[data-preview-'+name+']')
  const body=page.locator('body')
  const checkWidth=async()=>assert.equal(await body.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  const editor=page.getByLabel('批注内容',{exact:true})
  const select=page.getByRole('combobox',{name:/项目页面/})
  const slot=page.getByRole('combobox',{name:'区块',exact:true})
  const history=status=>page.locator('[data-review-check="'+status+'"]')
  await page.goto(origin+'/#/review')
  await page.locator('.wireframe button').first().waitFor()
  assert.equal(await page.locator('iframe').count(),0)
  await page.evaluate(()=>{
    const call=window.__TAURI__.core.invoke
    window.test={calls:[],checks:'blocked',decline:true,stop:false,seq:1}
    window.__TAURI__.core.invoke=async(name,args)=>{
      const f=window.test
      if(name==='project_review' && args.op==='review pull'){
        if(!args.payload.includeResolved)throw Error('Expected explicit history')
        const notes=await call(name,args)
        const result=f.checks
        const pageId=args.payload.pageId
        notes.items.push({status:'resolved',reviewId:'old',pageId,slot:null,message:'Prior note',resolutionCurrent:false})
        notes.validation={scope:pageId,status:result==='pass'?'current':result==='stale'?'stale':'unknown',
          result:result==='stale'?null:result,diagnostics:[{rule:'UI001',severity:'blocker',line:5,message:'Check spacing'}]}
        return notes
      }
      if(name!=='project_preview')return call(name,args)
      if(args.projectId!=='project-session')throw Error('Wrong session')
      f.calls.push(args)
      const {op,payload}=args
      if(op==='connect'){
        if(f.decline){f.decline=false;throw Error('operation cancelled')}
        return {previewId:'session',port:payload.port,pages:[{id:'connect',states:['loading','stress']},{id:'studio',states:[]}],status:'connected'}
      }
      if(payload.previewId!=='session')throw Error('Wrong preview')
      if(op==='close')return {status:'closed'}
      if(op==='open'){f.current=payload;return {status:'loaded',pageId:payload.pageId,selection:null}}
      if(op!=='read'||f.stop)throw Error('PREVIEW_UNAVAILABLE')
      return {status:'mounted',pageId:f.current.pageId,selection:{slot:'clients',seq:f.seq++}}
    }
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
  })
  const calls=()=>page.evaluate(()=>window.test.calls)
  const refresh=()=>page.getByRole('button',{name:'刷新',exact:true}).click()
  await refresh()
  await history('blocked').waitFor()
  await page.getByText('已核销 · 历史记录').waitFor()
  await page.locator('[data-copy-fix]').click()
  assert.match(await page.evaluate(()=>window.copied),/connect · UI001/)
  await page.evaluate(()=>window.test.checks='stale')
  await refresh()
  await history('stale').waitFor()
  assert.equal(await page.locator('[data-copy-fix]').count(),0)
  await slot.selectOption('')
  await editor.fill('整页说明应更醒目')
  await page.getByRole('button',{name:'添加批注',exact:true}).click()
  await page.getByText('整页说明应更醒目',{exact:true}).waitFor()
  await checkWidth()
  assert.deepEqual(await calls(),[])
  // Simulate inserting a whole over-long value, without using the system clipboard.
  const folder=evidenceDir()
  await el('port').focus()
  await page.keyboard.insertText('655350')
  await el('port').evaluate(field=>field.scrollIntoView({block:'center',behavior:'instant'}))
  if(folder)await page.screenshot({path:join(folder,'zh-375-port.png'),animations:'disabled'})
  await page.keyboard.press('Enter')
  assert.deepEqual({
    value:await el('port').inputValue(),disabled:await el('connect').isDisabled(),
    invalid:await el('port').getAttribute('aria-invalid'),
    connections:(await calls()).filter(c=>c.op==='connect').map(c=>c.payload.port)
  },{value:'655350',disabled:true,invalid:'true',connections:[]},'Never change an invalid pasted port into a different connection')
  assert.match(await el('port-error').innerText(),/1024.*65535/)
  assert.match(await el('port').getAttribute('aria-describedby'),/port-error/)
  await checkWidth()
  for(const invalid of ['52010x','1023','65536',' 5201','90.17','05201']){
    await el('port').fill(invalid)
    await page.keyboard.press('Enter')
    assert.equal(await el('connect').isDisabled(),true)
    assert.equal(await el('port').inputValue(),invalid)
    assert.equal((await calls()).length,0)
  }
  for(const valid of ['1024','65535']){
    await el('port').fill(valid)
    assert.equal(await el('connect').isDisabled(),false)
    assert.notEqual(await el('port').getAttribute('aria-invalid'),'true')
    assert.equal(await el('port-error').isVisible(),false)
  }
  await el('port').fill('5201')
  await el('port').press('Enter')
  await page.getByText('连接已取消。').waitFor()
  assert.equal((await calls()).length,1)
  await el('connect').click()
  await el('state').waitFor()
  assert.equal(await el('state').locator('option').count(),3)
  await el('state').selectOption('stress')
  await page.getByRole('combobox',{name:'宽度'}).selectOption('phone')
  await slot.selectOption('diagnostics')
  await editor.fill('保留当前草稿')
  await el('open').click()
  await el('status').filter({hasText:'尚未确认挂载'}).waitFor()
  assert.deepEqual((await calls()).at(-1).payload,{pageId:'connect',previewId:'session',state:'stress',viewport:'phone'})
  await el('selection').waitFor()
  assert.equal(await slot.inputValue(),'diagnostics')
  assert.equal(await editor.inputValue(),'保留当前草稿')
  await el('selection').press('Enter')
  assert.equal(await slot.inputValue(),'clients')
  await checkWidth()
  await select.selectOption('library')
  await page.getByText('该页面未开放实景预览。').waitFor()
  assert.equal(await el('open').count(),0)
  await select.selectOption('studio')
  await el('state').waitFor()
  assert.equal(await el('state').isDisabled(),true)
  await el('open').click()
  await el('status').filter({hasText:'尚未确认挂载'}).waitFor()
  assert.ok(!('state' in (await calls()).filter(c=>c.op==='open').at(-1).payload))
  await page.evaluate(()=>window.test.stop=true)
  await page.getByText(/无法验证预览/).waitFor()
  assert.equal(await el('status').count(),0)
  assert.ok(await page.locator('.wireframe').isVisible())
  await page.setViewportSize({width:1280,height:720})
  await checkWidth()
  await el('connect').click()
  await el('disconnect').click()
  await el('port').waitFor()
  assert.equal((await calls()).at(-1).op,'close')
  await el('connect').click()
  await el('disconnect').waitFor()
  const beforeImported=(await calls()).length
  await select.selectOption('review')
  await page.locator('[data-review-file]').filter({hasText:'app/pages/review.vue'}).waitFor()
  assert.deepEqual({
    adapterPanels:await el('panel').count(),portFields:await el('port').count(),
    importedGuide:await el('imported').count(),ipc:(await calls()).slice(beforeImported).map(c=>c.op)
  },{adapterPanels:0,portFields:0,importedGuide:1,ipc:['close']},'Switching to a source-bound imported page must release the adapter and offer structure only')
  assert.match(await el('imported').innerText(),/实际路由/)
  await page.locator('.wireframe button').first().waitFor()
  await checkWidth()
  await select.selectOption('connect')
  await el('port').waitFor()
  assert.equal(await el('port').inputValue(),'')
  assert.equal(await el('imported').count(),0)
  assert.equal((await calls()).length,beforeImported+1)
  await el('port').fill('5201')
  await el('connect').click()
  await el('disconnect').waitFor()
  project.revision='updated'
  await refresh()
  await page.getByText('项目版本已变化，请重新连接。').waitFor()
  assert.equal((await calls()).at(-1).op,'close')
  assert.equal(await el('port').inputValue(),'5201')
  await el('connect').click()
  await el('disconnect').waitFor()
  project.readOnly=true
  await refresh()
  await el('panel').waitFor({state:'detached'})
  assert.equal((await calls()).at(-1).op,'close')
  project.readOnly=false
  await refresh()
  await el('connect').click()
  await el('disconnect').waitFor()
  await page.goto(origin+'/#/library')
  await page.locator('[data-library-panel=icons]').waitFor()
  assert.equal((await calls()).at(-1).op,'close')
  await sharedPreview(page)
  assert.deepEqual(isolated.digest(),original)
  assert.deepEqual(errors,[])
  console.log('PASS Review: shared Vite selection, simulated native IPC, CLI notes, cancellation, draft protection, stale reports, port validation and release')
}finally{
  await browser?.close()
  await server?.close()
  cleanup()
}
