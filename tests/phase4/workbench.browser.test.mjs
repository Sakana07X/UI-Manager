import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'
import { attachProject,fixture,root } from './workbench.fixture.mjs'
import { studioFixture } from '../../apps/desktop/studio.vite.mjs'
import { exerciseBindingBatch } from './binding-batch.browser.mjs'

const binary = join(root,'target/debug',process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
const executablePath = [
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(path => path && existsSync(path))

// Bind doctor to B (not to the source checkout defined in A's Vite config).
function doctor(workspace,home) {
  return {name:'isolated-diagnostics',configurePreviewServer(server) {
    server.middlewares.use((req,res,next) => {
      if (req.url !== '/__ui-manager/doctor') return next()
      if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + req.socket.localPort) {
        res.writeHead(403).end()
        return
      }
      execFile(binary,['doctor','--workspace-dir',workspace,'--json'],{
        windowsHide:true,timeout:15000,env:{...process.env, UI_MANAGER_HOME:home},
      }, (err,stdout) => {
        if (err) return res.writeHead(500).end()
        const {kind,checks} = JSON.parse(stdout)
        res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({kind,checks}))
      })
    })
  }}
}

async function compile(directory, output) {
  await build({root:directory,
    resolve:{alias:{
      '../../../../packages/design-knowledge/extended.json':join(root,'packages/design-knowledge/extended.json'),
      '../../../../../packages/design-knowledge/extensions/reka-ui/LICENSE.txt?raw':join(root,'packages/design-knowledge/extensions/reka-ui/LICENSE.txt')+'?raw',
      '../../../../../../packages/design-knowledge/extensions/ui-moments/LICENSE.txt?raw':join(root,'packages/design-knowledge/extensions/ui-moments/LICENSE.txt')+'?raw',
      '../../../../../../packages/design-knowledge/extensions/uiverse-galaxy/LICENSE.txt?raw':join(root,'packages/design-knowledge/extensions/uiverse-galaxy/LICENSE.txt')+'?raw',
    }},
    configFile:join(root,'apps/desktop/vite.config.mjs'), logLevel:'error',
    build:{outDir:output,emptyOutDir:false}})
}

async function serve(directory,output,plugins=[]) {
  const server = await preview({root:directory,configFile:false,logLevel:'error',plugins,
    build:{outDir:output},preview:{host:'127.0.0.1',port:0,cors:false}})
  return {url:'http://127.0.0.1:'+server.httpServer.address().port,close:()=>server.close()}
}

async function canvas(page) {
  const diagnostics=page.locator('[data-canvas-block=diagnostics]')
  assert.equal(await diagnostics.locator('strong').innerText(),'工作区诊断')
  assert.doesNotMatch(await diagnostics.innerText(),/#diagnostics|<Diagnostics \/>/)
  assert.ok((await diagnostics.locator('[data-miniature]').count())>0)
  assert.equal(await page.locator('.studio-canvas').getAttribute('data-viewport-width'),'1280')
  assert.match(await page.locator('[data-current-view]').innerText(),/src\/views\/ConnectView.vue/)
  const shell=page.locator('[data-toggle-shell]')
  assert.equal(await shell.getAttribute('aria-pressed'),'false')
  assert.equal(await page.locator('[data-app-shell],.studio-canvas .nav').count(),0)
  await shell.click()
  assert.equal(await page.locator('[data-app-shell]').count(),1)
  const grid=page.locator('[data-toggle-grid]')
  assert.equal(await grid.getAttribute('aria-pressed'),'false')
  await grid.click()
  assert.equal(await page.locator('[data-grid-guides] i').count(),12)
  for(const size of [375,768,1280]){
    const button=page.locator('[data-viewport="'+size+'"]')
    await button.click()
    assert.equal(await button.getAttribute('aria-pressed'),'true')
    const width=Number(await page.locator('.studio-canvas').getAttribute('data-viewport-width'))
    assert.equal(width,size)
    assert.equal(await page.locator('[data-app-shell] [data-hamburger]').count(),Number(width<640))
    if(size===1280)await desktopColumns(page)
    assert.ok(await page.locator('.studio-frame').evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight))
  }
  await shell.click()
  assert.equal(await page.locator('[data-app-shell]').count(),0)
  await page.locator('[data-canvas-block=activity]').click()
  assert.ok(await page.locator('[data-edit-block=activity]').evaluate(el=>el===document.activeElement))
  assert.equal(await page.locator('[data-slot=stage] :is([data-grid-choice],[data-move],[data-developer])').count(),0)
  assert.equal(await page.locator('[data-developer]').evaluate(el=>el.open),false)
  await page.locator('[data-developer] summary').click()
  assert.match(await page.locator('[data-developer]').innerText(),/#activity/)
  await page.locator('[data-inspector=theme]').click()
  const theme=page.locator('.studio-properties')
  assert.doesNotMatch(await theme.innerText(),/tool-compact|comfortable|subtle|tabler/)
  assert.equal(await theme.locator('select').count(),0)
  for(const text of ['工具紧凑','应用均衡','阅读宽松','舒适','轻柔'])assert.ok((await theme.innerText()).includes(text))
  await page.locator('[data-outline=clients]').click()
  assert.equal(await page.locator('[data-inspector=block]').getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('[data-canvas-block=clients]').getAttribute('aria-pressed'),'true')
  await grid.click()
  assert.equal(await page.locator('[data-grid-guides]').count(),0)
  const choices=page.locator('[data-slot=properties] [data-grid-choice]')
  const widths=()=>choices.evaluateAll(nodes=>nodes.map(el=>el.dataset.gridChoice))
  assert.deepEqual(await widths(),['12'])
  await page.locator('[data-studio-page-option=sources]').click()
  await page.locator('[data-canvas-block=private-intake]').click()
  assert.deepEqual(await widths(),['6+6','8+4','4+8','3+9','9+3'])
  await choices.first().press('ArrowRight')
  assert.ok(await choices.nth(1).evaluate(el=>el===document.activeElement))
  await choices.nth(1).click()
  assert.equal(await page.locator('[data-canvas-block=private-intake]').evaluate(el=>el.style.gridColumn),'span 8')
  await choices.first().click()
  assert.equal(await page.locator('[data-canvas-block=private-intake]').evaluate(el=>el.style.gridColumn),'span 6')
  await page.locator('[data-studio-page-option=studio]').click()
  await page.locator('[data-outline=stage]').click()
  assert.deepEqual(await widths(),['4+4+4','3+6+3'])
  await page.locator('[data-studio-page-option=connect]').click()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
}

async function desktopColumns(page) {
  const nav=page.locator('.studio-canvas .nav[aria-hidden=true]')
  assert.equal(await nav.locator('button,a,[tabindex]').count(),0)
  assert.match(await nav.innerText(),/相邻页示意/)
  assert.match(await page.locator('[data-canvas-block=activity]').innerText(),/12\/12/)
  await page.locator('.pager button').last().click()
  await page.locator('[data-canvas-block=properties]').waitFor()
  const tracks=await page.locator('.studio-preview-row button').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().top))
  assert.equal(tracks.length,3)
  assert.equal(new Set(tracks).size,1)
  assert.ok(await page.locator('.studio-frame').evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight))
  await page.locator('.pager button').first().click()
  await page.locator('[data-canvas-block=diagnostics]').waitFor()
}

async function saveStandardColumns(page,isolated) {
  const row=draft=>draft.pages.find(p=>p.id==='studio').regions.main[0]
  const original=isolated.run('read').draft
  const before=row(original)
  assert.equal(before.grid,'3+6+3')
  assert.deepEqual(before.columns,['13.5rem','minmax(0,1fr)','18rem'])
  await page.locator('[data-studio-page-option=studio]').click()
  await page.locator('[data-outline=stage]').click()
  const hint=page.locator('#custom-columns-hint')
  assert.match(await hint.innerText(),/自定义列宽.*标准比例/)
  await page.locator('[data-grid-choice="4+4+4"]').click()
  assert.equal(await hint.count(),0)
  await page.getByRole('button',{name:'保存草稿',exact:true}).click()
  await page.getByText('已在本机保存，未同步到项目。',{exact:true}).waitFor()
  const {draft,saved}=isolated.run('read')
  assert.deepEqual(draft,original)
  const expected=structuredClone(original)
  delete row(expected).columns
  row(expected).grid='4+4+4'
  for(const block of row(expected).blocks)block.span=4
  assert.deepEqual(saved,expected)
}

test('production A edits only isolated B after review; B displays the new order, works and can undo', async t => {
  const isolated=fixture(t)
  const {workspace,home,digest}=isolated
  const original = digest()
  const sources = digest(true)
  const app = join(root,'apps/desktop')
  const folder = dirname(workspace)
  const outputA = join(folder,'built-a')
  const browser = await chromium.launch({executablePath,headless:true})
  const previous = process.env.UI_MANAGER_STUDIO_FIXTURE
  process.env.UI_MANAGER_STUDIO_FIXTURE = workspace
  try {
    await compile(app,outputA)
    const a = await serve(app,outputA,[studioFixture()])
    const page = await browser.newPage({viewport:{width:1280,height:850}})
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(20000)
    const button = name => page.locator('.studio').getByRole('button',{name})
    try {
      assert.equal((await page.request.get(a.url+'/__ui-manager/studio')).status(),403)
      await attachProject(page,isolated)
      await page.goto(a.url+'/#/studio')
      const handle = page.locator('[data-move="diagnostics"]')
      await handle.waitFor()
      await canvas(page)
      await page.locator('[data-inspector=proposal]').click()
      await page.locator('[data-canvas-block=diagnostics]').click()
      const label=page.locator('[data-block-label]')
      assert.ok(await page.getByRole('group',{name:'区块属性与行布局'}).isVisible())
      const name='连接状态'
      await label.fill('🌿'.repeat(80))
      for(const invalid of ['<tag>','{x}','a\u007fb','名'.repeat(81)]){
        await label.fill(invalid)
        assert.equal(await label.inputValue(),'🌿'.repeat(80))
        assert.equal(await label.getAttribute('aria-invalid'),'true')
        assert.equal(await label.getAttribute('aria-describedby'),'block-label-error')
        assert.ok(await page.locator('#block-label-error[role=alert]').isVisible())
      }
      await label.fill(name)
      assert.equal(await label.getAttribute('aria-invalid'),'false')
      assert.equal(await label.getAttribute('aria-describedby'),null)
      assert.equal(await page.locator('[data-canvas-block=diagnostics] strong').innerText(),name)
      assert.equal(await page.locator('[data-outline=diagnostics] span').innerText(),name)
      await button('审阅差异').click()
      const compare=page.locator('.studio-dialog[open] .review-compare')
      assert.match(await compare.innerText(),/工作区诊断[\s\S]*连接状态/)
      await page.keyboard.press('Escape')
      assert.deepEqual(digest(),original)
      await label.fill('工作区诊断')
      assert.ok(await button('审阅差异').isDisabled())
      await handle.dragTo(page.locator('[data-move=clients]'))
      assert.equal(await page.locator('[data-move]').first().getAttribute('data-move'),'clients')
      await handle.press('Alt+ArrowUp')
      assert.equal(await page.locator('[data-move]').first().getAttribute('data-move'),'diagnostics')
      await handle.press('Alt+ArrowDown')
      assert.equal(await handle.evaluate(el=>el===document.activeElement),true)
      const order = () => page.locator('[data-move]').evaluateAll(els=>els.map(el=>el.dataset.move))
      assert.deepEqual((await order()).slice(0,2),['clients','diagnostics'])
      const stage=page.locator('[data-slot=stage]')
      await page.setViewportSize({width:1280,height:450})
      const scroll=await stage.evaluate(el=>{el.scrollTop=320;return el.scrollTop})
      assert.ok(scroll>0)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight===window.innerHeight))
      await page.locator('[data-workbench-mode=review]').evaluate(link=>link.click())
      assert.equal(await page.locator('[data-studio-pages] [aria-current]').getAttribute('data-studio-page-option'),'connect')
      await page.locator('[data-workbench-mode=edit]').click()
      await page.waitForFunction(top=>Math.abs(document.querySelector('[data-slot=stage]').scrollTop-top)<2,scroll)
      assert.deepEqual((await order()).slice(0,2),['clients','diagnostics'])
      await page.setViewportSize({width:1280,height:850})
      const sync=page.locator('[data-sync-layout]')
      assert.equal(await sync.isEnabled(),true)
      await sync.click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      assert.match(await dialog.textContent(),/connect.layout.vue/)
      assert.match(await dialog.locator(".review-compare").first().innerText(),/diagnostics · 工作区诊断 → clients · 项目页面与绑定[\s\S]*clients · 项目页面与绑定 → diagnostics · 工作区诊断/)
      assert.deepEqual(digest(),original)
      await page.keyboard.press('Escape')
      assert.deepEqual(digest(),original)
      await label.fill(name)
      await button('审阅差异').click()
      await button('确认同步').click()
      await page.getByText('已同步并重新编译。',{exact:true}).waitFor()
      assert.equal(isolated.run('read').draft.pages.find(p=>p.id==='connect').regions.main[1].blocks[0].label,name)
      assert.deepEqual(digest(true),sources)
      const outputB = join(folder,'built-b')
      await compile(workspace,outputB)
      const b = await serve(workspace,outputB,[doctor(workspace,home)])
      try {
        const actual = await browser.newPage()
        actual.on('pageerror',e=>errors.push(e.message))
        await attachProject(actual,isolated,{doctorUrl:true})
        await actual.goto(b.url+'/#/connect')
        await actual.getByText(/只读检查/).waitFor()
        const slots = await actual.locator('[data-page="connect"] [data-slot]').evaluateAll(els => els.map(el=>el.dataset.slot))
        assert.deepEqual(slots.slice(0,2),['clients','diagnostics'])
        const again = actual.getByRole('button',{name:'重新诊断'})
        await again.focus()
        assert.equal(await again.evaluate(el=>el===document.activeElement),true)
        const response = actual.waitForResponse(r=>r.url().endsWith('/__ui-manager/doctor'))
        await again.press('Enter')
        assert.equal((await response).status(),200)
        await actual.getByText(/只读检查/).waitFor()
        await actual.close()
      } finally { await b.close() }
      await button('预览撤回').click()
      await button('确认撤回').click()
      await page.getByText('已撤回并重新编译。',{exact:true}).waitFor()
      assert.deepEqual(digest(),original)
      assert.deepEqual((await order()).slice(0,2),['diagnostics','clients'])
      await page.setViewportSize({width:375,height:800})
      await canvas(page)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await saveStandardColumns(page,isolated)
      assert.deepEqual(digest(),original)
      await page.close()
    } finally { await a.close() }
    const demo = await serve(app,outputA)
    try {
      const readOnly = await browser.newPage()
      await readOnly.goto(demo.url+'/#/studio')
      await readOnly.locator('[data-project-state=empty]').waitFor()
      assert.ok(await readOnly.locator('[data-choose-project]').isDisabled())
      assert.equal(await readOnly.locator('[data-move],.checks').count(),0)
      await readOnly.close()
      await importedPages(browser,demo.url,isolated.run('read'),1160,'zh')
      await importedPages(browser,demo.url,isolated.run('read'),375,'en')
      await exerciseBindingBatch(browser,demo.url,isolated.run('read'))
    } finally { await demo.close() }
    assert.deepEqual(errors,[])
  } finally {
    if (previous === undefined) delete process.env.UI_MANAGER_STUDIO_FIXTURE
    else process.env.UI_MANAGER_STUDIO_FIXTURE=previous
    await browser.close()
  }
})

// Synthetic IPC covers ambiguous titles and partial binding. The filesystem
// and compiler exercise above uses a separate, real disposable project.
async function importedPages(browser,url,doc,width,lang) {
  const page=await browser.newPage({viewport:{width,height:720},deviceScaleFactor:1.25})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(7500)
  await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
  await page.addInitScript(({doc,lang})=>{
    localStorage.setItem('ui-manager:workbench:v1',JSON.stringify({lang,appearance:lang==='zh'?'light':'dark'}))
    const pages=Array.from({length:71},(_,i)=>({
      id:'admin-area-'+i+'-index',title:'index',route:'/admin-area-'+i+'-index',view:'src/views/admin/area-'+i+'/index.vue',imported:true
    }))
    doc.projectName='Inventory'
    doc.draft.pages=pages.map(({id,title})=>({id,title,overlays:[],regions:{main:[{grid:'12',blocks:[{id:'content',span:12}]}]}}))
    doc.draft.density='comfortable'
    // Restoring the label after deleting it moves it behind interactions.
    doc.draft.pages[30].regions.main[0].blocks[0].label='库存明细'
    doc.draft.pages[30].regions.main[0].blocks[0].interactions=[{trigger:'click',target:'refresh'}]
    doc.draft.pages[62].regions.main.push({grid:'12',blocks:[{id:'summary',span:12}]})
    doc.routes=Object.fromEntries(pages.map(p=>[p.id,p.route]))
    const project={id:'isolated',name:'Inventory',ready:true,target:'vue3',gate:'L1',revision:'current',pages,
      bindingPending:pages.map(p=>p.view),bindingStatus:'unverified'}
    const state=window.onboard={events:[],reason:'manifest-missing',project,report:'',scope:'project'}
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{state.report=value}}})
    window.__TAURI__={core:{async invoke(name,{op,payload}={}){
      state.events.push(op||name)
      if(name==='desktop_status')return {appVersion:'test',updates:'unconfigured',project:structuredClone(project)}
      if(name==='workspace_doctor') {
        const missing=state.reason==='files-missing'
        return {kind:'doctor',checks:{project:true,lock:true,layout:false,cli:true,writable:true},
          layoutDetail:{reason:state.reason,pageCount:71,expectedCount:78,matchedCount:missing?77:0,missingCount:missing?1:0,
            unreadableCount:0,emptyCount:0,changedCount:0,examples:missing?['src/ui-gen/'+pages[30].id+'.layout.vue']:[]}}
      }
      if(op==='context')return {page:payload.pageId,rows:[['content']],view:pages.find(p=>p.id===payload.pageId).view,complete:true,notes:0}
      if(op==='binding status'){
        if(name!=='project_review'||state.binding==='error')throw Error('Could not read view')
        const selected=pages.find(p=>p.id===payload.pageId)
        const bound=state.binding==='ok'
        return {scope:'page',pageId:state.binding==='foreign'?'different':selected.id,view:selected.view,
          layout:'src/ui-gen/'+selected.id+'.layout.vue',expectedImport:'../../../ui-gen/'+selected.id+'.layout.vue',
          expectedSlots:['content'],importKind:bound?'nuxt-root':null,status:bound?'bound':'pending',
          reason:state.binding||'layout-missing',runtimeVerified:false}
      }
      if(op==='review pull')return {items:[],complete:true}
      if(op==='studio read')return structuredClone(doc)
      if(op==='studio preview' && payload.draft.density===doc.draft.density && payload.draft.pages[62].regions.main[0].blocks[0].id==='summary') {
        state.offer='one-page-'+state.events.filter(x=>x==='studio preview').length
        return {base:doc.revision,review:state.offer,kind:'apply',changes:[{key:pages[62].id,before:doc.draft.pages[62],after:payload.draft.pages[62]}],
          outputs:['src/ui-gen/'+pages[62].id+'.layout.vue'],pending:project.bindingPending,blockingPending:[],scope:'page',pageId:pages[62].id,lockChanged:false}
      }
      if(op==='studio apply' && payload.approved && state.offer && payload.review===state.offer && payload.base===doc.revision) {
        state.offer=null
        if(!state.approve)throw Error('operation cancelled')
        doc.draft=JSON.parse(JSON.stringify(payload.draft))
        return {scope:'page',pageId:pages[62].id}
      }
      if(op==='studio preview')return {base:doc.revision,review:'preview-only',kind:'apply',changes:[{key:'density',before:'comfortable',after:'compact'}],
        outputs:pages.map(p=>'src/ui-gen/'+p.id+'.layout.vue'),pending:project.bindingPending,blockingPending:project.bindingPending,scope:'project',lockChanged:false}
      throw Error('Unexpected operation: '+name+' '+op)
    }}}
  },{doc,lang})
  await page.goto(url+'/#/connect')
  const layout=page.locator('[data-check=layout]')
  const detail=page.locator('[data-check-detail=layout]')
  await page.locator('dd.warn').waitFor()
  const binding=page.locator('[data-page-binding]')
  const verify=binding.locator('[data-check-binding]')
  const outcome=state=>binding.locator('[data-source-result="'+state+'"]')
  const setBinding=state=>page.evaluate(s=>{window.onboard.binding=s},state)
  await verify.press('Enter')
  await outcome('pending').filter({hasText:/缺少|missing/}).waitFor()
  await setBinding('foreign')
  await verify.press('Enter')
  await binding.locator('[data-binding-error]').waitFor()
  assert.equal(await outcome('bound').count(),0)
  await setBinding('slots')
  await verify.press('Enter')
  await outcome('pending').filter({hasText:/插槽|slots/}).waitFor()
  await setBinding('ok')
  const beforeCheck=await page.evaluate(()=>window.onboard.events.length)
  await verify.press('Enter')
  await outcome('bound').waitFor()
  // A stale or missing cache returns the entire imported list. It says nothing
  // about how many files were pending when the last build actually ran.
  const unavailable=/暂无匹配的构建记录|No matching build record/i
  const confirmed=/构建记录已核实全部导入页|Build record confirms all imported pages/i
  assert.doesNotMatch(await outcome('bound').innerText(),/\b70\b|\b71\b/)
  assert.match(await outcome('bound').innerText(),unavailable)
  assert.match(await outcome('bound').innerText(),/Nuxt[\s\S]+ui-manager build --json/)
  assert.deepEqual(await page.evaluate(index=>window.onboard.events.slice(index),beforeCheck),['binding status'])
  assert.equal(await page.evaluate(()=>window.onboard.project.bindingPending.length),71)
  await setBinding('error')
  await verify.press('Enter')
  await binding.locator('[data-binding-error]').waitFor()
  assert.equal(await outcome('bound').count(),0)
  await setBinding('ok')
  await verify.press('Enter')
  await outcome('bound').waitFor()
  await page.locator('[data-project-page="admin-area-1-index"]').click()
  await page.locator('#project-page code').first().filter({hasText:'area-1/'}).waitFor()
  assert.equal(await outcome('bound').count(),0)
  await page.locator('[data-project-page="admin-area-0-index"]').click()
  const batch=page.locator('[data-binding-batch]')
  await batch.locator('summary').press('Enter')
  assert.match(await batch.locator('summary').innerText(),/导入页清单|Imported pages/)
  assert.match(await batch.locator('p').first().innerText(),unavailable)
  const batchText=await batch.locator('pre').textContent()
  assert.match(batchText,unavailable)
  assert.match(batchText,/先只读检查|Start read-only/)
  assert.match(batchText,/拟议差异|proposed diffs/)
  assert.match(batchText,/binding status --page <id> --workspace-dir \. --json/)
  assert.equal(batchText.split('\n').filter(line=>line.startsWith('admin-area-')).length,71)
  const beforeCopy=await page.evaluate(()=>window.onboard.events.slice())
  await batch.locator('[data-copy-batch]').press('Enter')
  assert.equal(await page.evaluate(()=>window.onboard.report),batchText)
  assert.deepEqual(await page.evaluate(()=>window.onboard.events),beforeCopy)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await batch.locator('summary').press('Enter')
  await layout.hover()
  await detail.waitFor()
  assert.match(await detail.innerText(),/generated\.json/)
  assert.equal(await detail.locator('[data-layout-counts]').count(),0)
  await page.keyboard.press('Escape')
  await detail.waitFor({state:'hidden'})
  await layout.focus()
  await detail.waitFor()
  await layout.press('Enter')
  await page.waitForFunction(()=>document.activeElement?.id==='check-detail')
  await page.keyboard.press('Escape')
  await detail.waitFor({state:'hidden'})
  assert.ok(await layout.evaluate(el=>el===document.activeElement))
  await layout.press('Enter')
  await detail.locator('[data-diagnostic-copy]').click()
  assert.match(await page.evaluate(()=>window.onboard.report),/ui-manager doctor --json/)
  await page.evaluate(()=>{window.onboard.reason='files-missing'})
  await page.getByRole('button',{name:/重新诊断|Run again/}).click()
  await layout.click()
  await detail.locator('[data-layout-counts]').waitFor()
  assert.match(await detail.innerText(),/77\s*\/\s*78/)
  await detail.getByRole('link').click()
  const filter=page.locator('[data-studio-filter]')
  const current=page.locator('[data-current-view]')
  await filter.waitFor()
  assert.match(await current.innerText(),/area-30\//)
  const review=page.getByRole('button',{name:/审阅差异|Review changes/})
  assert(await review.isDisabled())
  assert.match(await page.locator('[data-sync-reason]').innerText(),/单区块|single section/)
  const help=page.locator('[data-sync-help]')
  if(width>1100) {
    await help.hover()
    await page.getByRole('tooltip').waitFor()
    await help.focus()
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('tooltip').count(),0)
    await help.press('Enter')
    assert.ok(await page.locator('.sync-guide').evaluate(e=>e===document.activeElement))
  }
  await importedCanvas(page)
  await filter.fill('admin/area-62/')
  await filter.press('Enter')
  await current.filter({hasText:'area-62'}).waitFor()
  const record=page.locator('[data-studio-pending]')
  assert.match(await record.innerText(),unavailable)
  await verify.press('Enter')
  await outcome('bound').filter({hasText:unavailable}).waitFor()
  assert.match(await record.innerText(),unavailable)
  assert.doesNotMatch(await record.innerText(),/待核实|pending/i)
  await page.locator('[data-binding-copy]').click()
  assert.match(await page.evaluate(()=>window.onboard.report),/context --page admin-area-62-index/)
  await page.evaluate(()=>{window.onboard.project.bindingPending.splice(62,1);window.onboard.project.bindingStatus='pending'})
  assert.match(await page.evaluate(()=>window.onboard.report),/binding status --page admin-area-62-index --workspace-dir \. --json/)
  await page.locator('[data-binding-refresh]').click()
  await page.locator('[data-binding-guide]').filter({hasText:/70\s*(?:页待核实，共|pending of)\s*71/}).waitFor()
  assert.equal(await outcome('bound').count(),0)
  await verify.press('Enter')
  await outcome('bound').filter({hasText:/70/}).waitFor()
  assert.doesNotMatch(await outcome('bound').innerText(),unavailable)
  assert.equal(await page.locator('[data-binding-copy]').count(),0)
  await page.locator('[data-inspector=theme]').click()
  await page.locator('[data-canvas-mode] input[value=dark]').check()
  assert(await review.isDisabled())
  await page.locator('.studio-properties input[value=compact]').check()
  assert(await review.isEnabled())
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await review.click()
  const blocker=page.locator('[data-binding-block]')
  await blocker.waitFor()
  assert.ok(await blocker.evaluate(el=>el.getBoundingClientRect().top>=0 && el.getBoundingClientRect().top<innerHeight))
  const files=page.locator('[data-output-list]')
  assert.equal(await files.evaluate(el=>el.open),false)
  assert.match(await files.locator('summary').innerText(),/71/)
  await files.locator('summary').press('Enter')
  assert.equal(await files.locator('li').count(),71)
  await files.locator('summary').press('Enter')
  assert(await page.getByRole('button',{name:/确认同步|Confirm sync/}).isDisabled())
  await page.locator('[data-binding-block] button').click()
  await current.filter({hasText:'area-0/'}).waitFor()
  assert(!(await page.evaluate(()=>window.onboard.events.includes('studio apply'))))
  // The bridge, not the UI, decides whether a scope-bound review is eligible.
  await page.locator('.studio-properties input[value=comfortable]').check()
  await selectImportedPage(page)
  await page.locator('[data-inspector=block]').click()
  await page.locator('[data-move=content]').press('Alt+ArrowDown')
  const beforeApproval=await page.evaluate(()=>window.onboard.events.length)
  const approvalEvents=()=>page.evaluate(start=>window.onboard.events.slice(start).filter(op=>op.startsWith('studio ')),beforeApproval)
  await review.click()
  await page.locator('[data-page-sync]').filter({hasText:'admin-area-62-index'}).waitFor()
  const confirm=page.getByRole('button',{name:/确认同步|Confirm sync/})
  assert(await confirm.isEnabled())
  await confirm.click()
  const cancelled=page.locator('.studio [role=alert],.studio [role=status]').filter({hasText:/项目未修改|Project unchanged/})
  await cancelled.waitFor()
  const outcomeAfterCancel={
    feedback:await cancelled.getAttribute('role'),
    discard:await page.getByRole('button',{name:/重新读取并放弃草稿|Reload and discard edits/}).count(),
    restored:await review.evaluate(el=>el===document.activeElement),
    selection:await page.locator('[data-studio-pages] [aria-current=page]').getAttribute('data-studio-page-option'),
    order:await page.locator('[data-move]').evaluateAll(nodes=>nodes.map(el=>el.dataset.move)),
    events:await approvalEvents()
  }
  assert.deepEqual(outcomeAfterCancel,{feedback:'status',discard:0,restored:true,selection:'admin-area-62-index',
    order:['summary','content'],events:['studio preview','studio apply']})
  assert(await review.isEnabled())
  await page.evaluate(()=>{window.onboard.approve=true})
  await page.keyboard.press('Enter')
  await confirm.waitFor()
  assert.deepEqual(await approvalEvents(),['studio preview','studio apply','studio preview'])
  await confirm.click()
  await page.locator('.studio [role=status]').filter({hasText:/仅同步当前页|Saved one page/}).waitFor()
  assert(await review.isDisabled())
  assert.match(await page.locator('[data-binding-guide]').innerText(),/70\s*(?:页待核实，共|pending of)\s*71/)
  assert.equal(await page.evaluate(()=>window.onboard.events.filter(x=>x==='studio apply').length),2)
  await page.locator('[data-workbench-mode=review]').press('Enter')
  const selector=page.locator('[data-studio-pages]')
  await selector.waitFor()
  const labels=await selector.locator('button').evaluateAll(items=>items.map(el=>el.getAttribute('aria-label')))
  assert.equal(new Set(labels).size,71)
  assert.equal(labels[18],'index · src/views/admin/area-18/index.vue')
  await selector.locator('[data-studio-page-option=admin-area-18-index]').click()
  await page.locator('[data-review-file]').filter({hasText:'src/views/admin/area-18/index.vue'}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
  await batch.locator('summary').filter({hasText:'70'}).waitFor()
  await batch.locator('summary').press('Enter')
  await batch.locator('[data-copy-batch]').press('Enter')
  const pending=await page.evaluate(()=>window.onboard.report)
  assert.equal(pending.split('\n').filter(line=>line.startsWith('admin-area-')).length,70)
  assert(!pending.includes('admin-area-62-index'))
  assert.doesNotMatch(pending,unavailable)
  const beforeRefresh=await page.evaluate(()=>{
    delete window.onboard.project.pages[1].imported
    window.onboard.project.bindingPending=[]
    window.onboard.project.bindingStatus='confirmed'
    return window.onboard.events.length
  })
  await page.getByRole('button',{name:/刷新上下文|Refresh context/}).click()
  await batch.waitFor({state:'detached'})
  await page.locator('#project-page').filter({hasText:confirmed}).waitFor()
  assert.equal(await outcome('bound').count(),0)
  await page.locator('#primary-rail a[href$="/studio"]').click()
  await record.filter({hasText:confirmed}).waitFor()
  const generated=page.locator('[data-studio-page-option=admin-area-1-index]')
  assert.equal(await generated.locator('[data-page-binding-state]').count(),0)
  assert.equal(await generated.getAttribute('title'),'index · /admin-area-1-index')
  assert.equal(await page.locator('[data-binding-copy]').count(),0)
  assert(!await page.evaluate(start=>window.onboard.events.slice(start).some(op=>['studio apply','build','binding status'].includes(op)),beforeRefresh))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert(!await page.evaluate(()=>window.onboard.events.includes('review add')))
  assert.deepEqual(errors,[])
  await page.close()
}

async function importedCanvas(page) {
  const content=page.locator('[data-canvas-block=content]')
  assert.equal(await content.locator('.action').innerText(),'refresh')
  assert.equal(await content.locator('code').count(),0)
  assert.match(await page.locator('[data-current-view]').innerText(),/src\/views\/admin\/area-30\/index.vue/)
  assert.match(await content.innerText(),/暂无源码摘要|Source summary unavailable/)
  await content.click()
  const label=page.locator('[data-block-label]')
  const choose=page.locator('[data-choose-project]')
  assert.equal(await label.inputValue(),'库存明细')
  await label.fill('')
  assert.ok(await choose.isDisabled())
  await label.fill('库存明细')
  assert.ok(await choose.isEnabled())
  assert.ok(await page.locator('[data-sync-layout]').isDisabled())
  const actions=page.locator('[data-single-import]')
  assert.match(await actions.locator('a').getAttribute('href'),/\/review$/)
  await actions.locator('button').first().click()
  assert.ok(await page.locator('[data-design-current]').evaluate(el=>el===document.activeElement))
  await actions.locator('button').last().click()
  assert.ok(await page.locator('[data-plan-pages]').evaluate(el=>el===document.activeElement))
  const state=page.locator('[data-studio-pages] [aria-current=page] [data-page-binding-state]')
  assert.equal(await state.getAttribute('data-page-binding-state'),'unknown')
}

async function selectImportedPage(page) {
  const option=page.locator('[data-studio-page-option=admin-area-62-index]')
  await option.click()
  assert.equal(await option.getAttribute('aria-current'),'page')
  assert.match(await option.innerText(),/\/admin-area-62-index/)
  assert.match(await option.locator('[data-page-binding-state]').getAttribute('aria-label'),/已核实|Confirmed/)
  await option.press('ArrowDown')
  const next=page.locator('[data-studio-page-option=admin-area-63-index]')
  assert.ok(await next.evaluate(el=>el===document.activeElement))
  assert.equal(await next.locator('[data-page-binding-state]').getAttribute('data-page-binding-state'),'pending')
}

