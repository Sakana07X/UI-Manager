import assert from 'node:assert/strict'
import {join} from 'node:path'
import {createServer} from 'vite'
import vue from '@vitejs/plugin-vue'
import {uiManagerPreview} from '@ui-manager/target-vue3/preview'
import {root} from './workbench.fixture.mjs'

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

async function selectLiveBlock(page,live,port,events,isolated){
  const mode=name=>page.locator('[data-workbench-mode='+name+']')
  await page.locator('[data-studio-page-option=library]').click()
  await page.locator('[data-stage=live]').click()
  await page.locator('[data-preview-port]').fill(String(port))
  await page.locator('[data-preview-connect]').click()
  await page.locator('[data-preview-open]').click()
  await page.locator('[data-preview-status]').filter({hasText:'已确认页面挂载'}).waitFor()
  await mode('edit').click()
  await page.locator('[data-workbench-live]').filter({hasText:'127.0.0.1:'+port}).waitFor()
  await page.locator('[data-preview-disconnect]').waitFor()
  await page.locator('[data-inspector=theme]').click()
  await page.evaluate(()=>{document.hasFocus=()=>false})
  await live.locator('[data-slot=library-header] h1').click()
  const row=page.locator('[data-edit-block=library-header]')
  await page.locator('[data-edit-block=library-header]:focus').waitFor()
  await page.evaluate(()=>{delete document.hasFocus})
  assert.ok(await row.isVisible())
  assert.equal(await page.locator('[data-inspector=block]').getAttribute('aria-pressed'),'true')
  await page.locator('[data-stage=blueprint]').click()
  assert.equal(await page.locator('[data-canvas-block=library-header]').getAttribute('aria-pressed'),'true')
  await page.locator('[data-canvas-block=knowledge-library]').click()
  await page.waitForFunction(count=>window.test.reads>count,await page.evaluate(()=>window.test.reads))
  assert.equal(await page.locator('[data-canvas-block=knowledge-library]').getAttribute('aria-pressed'),'true')
  await page.locator('[data-stage=live]').click()
  await mode('review').click()
  await page.locator('[data-preview-status]').filter({hasText:'已确认页面挂载'}).waitFor()
  assert.equal(await page.locator('[data-studio-pages] [aria-current]').getAttribute('data-studio-page-option'),'library')
  assert.deepEqual(events.filter(op=>op!=='read'),['connect','open'])
  const storage=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))
  assert.ok(!storage.includes(String(port)) && !storage.includes('local-session') && !storage.includes(JSON.stringify(isolated.workspace)))
  await page.locator('[data-preview-disconnect]').click()
  await page.locator('[data-preview-port]').waitFor()
  assert.deepEqual(events.filter(op=>op!=='read'),['connect','open','close'])
  assert.ok(live.isClosed())
}

export async function sharedPreview(browser,page,isolated){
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
    await selectLiveBlock(page,live,port,events,isolated)
  }finally{
    await live.close()
    await vite.close()
  }
}
