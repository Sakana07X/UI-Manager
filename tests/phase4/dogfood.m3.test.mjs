import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync,existsSync,mkdtempDisposableSync,readdirSync,readFileSync,realpathSync} from 'node:fs'
import {dirname,join,relative} from 'node:path'
import test from 'node:test'
import {chromium} from 'playwright-core'
import {build,preview} from 'vite'
import {manifest,root} from '../../tools/quality/files.mjs'
import {apply,changed,read} from './workbench.fixture.mjs'

const ids = ['connect','studio','agent','library','sources','settings','review']
const brief = '.ui-manager.json'
const layout = 'src/ui-gen/connect.layout.vue'
const generated = '.ui-manager/generated.json'
const message = 'Check the client list above diagnostics.'

function desktop(t) {
  const target = join(root,'target')
  const tmp = mkdtempDisposableSync(join(target,'dogfood-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(tmp.path)),realpathSync(target))
    tmp.remove()
  })
  // Preserve relative imports for both vue-tsc and the production bundle.
  const files = manifest.filter(file => file.startsWith('apps/desktop/'))
  files.push('packages/design-knowledge/extended.json',...['reka-ui','ui-moments','uiverse-galaxy'].map(id=>'packages/design-knowledge/extensions/'+id+'/LICENSE.txt'))
  for (const file of files) cpSync(join(root,file),join(tmp.path,file))
  const workspace = join(tmp.path,'apps/desktop')
  const home = join(tmp.path,'state')
  const env = {...process.env,UI_MANAGER_HOME:home}
  function invoke(name,args,input) {
    const exe = join(target,'debug',name+(process.platform==='win32'?'.exe':''))
    return execFileSync(exe,[...args,'--workspace-dir',workspace],{
      input,env,encoding:'utf8',timeout:120000,windowsHide:true,stdio:'pipe',
    })
  }
  const cli = (...args) => JSON.parse(invoke('ui-manager',[...args,'--json']))
  const studio = (op,payload={}) => JSON.parse(invoke('ui-manager',['studio',op,'--stdin','--json'],JSON.stringify(payload)))
  const mcp = input => invoke('ui-manager-mcp',[],input)
  return {workspace,home,cli,studio,mcp}
}

function digest(workspace) {
  const files = readdirSync(workspace,{recursive:true,withFileTypes:true})
  return Object.fromEntries(files.filter(entry => entry.isFile()).map(entry => {
    const path = join(entry.parentPath,entry.name)
    return [relative(workspace,path).replaceAll('\\','/'),createHash('sha256').update(readFileSync(path)).digest('hex')]
  }))
}

function verifyEdit(workspace,before) {
  const after = digest(workspace)
  const expected = {...before}
  for (const file of [brief,layout,generated]) {
    assert.notEqual(after[file],before[file],file)
    expected[file] = after[file]
  }
  assert.deepEqual(after,expected)
  const source = readFileSync(join(workspace,layout),'utf8')
  assert.deepEqual([...source.matchAll(/data-slot="([^"]+)"/g)].map(m => m[1]),['clients','diagnostics','activity'])
  assert.equal(read(join(workspace,generated))['connect.layout.vue'],after[layout])
  return after
}

function passed({via,receipt,...report},entry) {
  assert.equal(via,entry)
  assert.match(receipt,/^UIM-PASS-[A-F0-9]{12}$/)
  assert.equal(report.scope,'all')
  assert.equal(report.status,'pass')
  assert.equal(report.exitCode,0)
  assert.equal(report.blockers,0)
  assert.equal(report.warnings,0)
  assert.deepEqual(report.skipped,[])
  if (report.diagnostics!==undefined) assert.equal(report.complete,true)
  return report
}

function stdio({workspace,home,mcp},calls) {
  const protocolVersion = '2025-11-25'
  const outside = ['context',{workspaceDir:home,pageId:'connect'}]
  const requests = [
    {id:1,method:'initialize',params:{protocolVersion,capabilities:{},clientInfo:{name:'desktop-test',version:'1'}}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'},
    ...[outside,...calls].map(([name,args],i) => ({
      id:3+i,method:'tools/call',params:{name,arguments:{workspaceDir:workspace,...args}},
    })),
  ]
  const input = requests.map(request => JSON.stringify({jsonrpc:'2.0',...request})).join('\n')+'\n'
  const rows = mcp(input).trim().split(/\r?\n/).map(line => JSON.parse(line))
  assert.equal(rows.length,calls.length+3)
  rows.forEach((row,i) => {
    assert.equal(row.jsonrpc,'2.0')
    assert.equal(row.id,i+1)
  })
  assert.equal(rows[0].result.protocolVersion,protocolVersion)
  const names = rows[1].result.tools.map(tool => tool.name)
  for (const [name] of calls) assert.ok(names.includes(name),name)
  const denied = rows[2].error
  assert.equal(denied.code,-32602)
  assert.equal(denied.message,'Workspace not registered')
  return rows.slice(3).map(({result,error}) => {
    assert.equal(result?.isError,false,JSON.stringify(error ?? result?.structuredContent))
    return result.structuredContent
  })
}

function parity(project,pages,edited) {
  const {cli,workspace} = project
  const calls = []
  const expected = []
  for (const page of pages) {
    const {id:pageId,view,route,regions} = page
    const context = cli('context','--page',pageId)
    assert.ok(context.task)
    assert.equal(context.page,pageId)
    assert.equal(context.view,view)
    assert.equal(context.complete,true)
    assert.equal(context.notes,pageId==='connect'?1:0)
    assert.deepEqual(context.rows,regions.main.map(row => row.blocks.map(block => block.id)))
    // Context carries slot order. Existing-page composition also returns routes, grids and column tracks.
    const composition = cli('compose','--page',pageId)
    assert.equal(composition.source,'existing')
    assert.equal(route,'/'+pageId)
    assert.deepEqual(composition.page,page)
    calls.push(['context',{pageId,task:context.task}],['compose',{pageId}])
    expected.push(context,composition)
  }
  const built = cli('build')
  assert.equal(built.build,'ok')
  const outputs = digest(workspace)
  assert.deepEqual(outputs,edited)
  calls.push(['check',{all:true}],['build',{}])
  const replies = stdio(project,calls)
  assert.deepEqual(digest(workspace),outputs)
  assert.deepEqual(replies.pop(),built)
  const checked = replies.pop()
  assert.deepEqual(replies,expected)
  const report = cli('check','--all')
  assert.notEqual(checked.receipt,report.receipt)
  assert.deepEqual(passed(checked,'mcp'),passed(report,'cli'))
  return report
}

function annotate(cli) {
  const note = cli('review','add','--page','connect','--slot','clients','--message',message)
  assert.ok(note.reviewId)
  assert.equal(note.status,'open')
  const pulled = cli('review','pull','--page','connect')
  assert.equal(pulled.complete,true)
  assert.deepEqual(pulled.items,[{...note,pageId:'connect',slot:'clients',message}])
  return note.reviewId
}

function resolveNote(cli,reviewId,{snapshot,receipt}) {
  const result = cli('review','resolve','--id',reviewId,'--rev',snapshot,'--receipt',receipt)
  assert.deepEqual(result,{reviewId,status:'resolved',revision:snapshot})
  const pending = cli('review','pull','--page','connect')
  assert.equal(pending.complete,true)
  assert.deepEqual(pending.items,[])
}

// Only the native transport is substituted. Every read targets this copy.
async function attach(page,{cli,studio},doc) {
  const project = {id:'desktop',name:doc.projectName,target:doc.target,gate:doc.gateLevel,
    ready:true,revision:studio('read').revision,pages:doc.pages}
  await page.exposeBinding('desktopRead',({frame},name,args) => {
    assert.equal(frame,page.mainFrame())
    if (name==='desktop_status') return {appVersion:'test',updates:'unconfigured',project,activity:{events:[],usage:null}}
    assert.equal(args.projectId,project.id)
    if (name==='workspace_doctor') return cli('doctor')
    if (name==='studio' && args.op==='studio read') return studio('read')
    assert.equal(name,'project_review')
    const {pageId} = args.payload
    assert.ok(ids.includes(pageId))
    if (args.op==='context') return cli('context','--page',pageId)
    assert.equal(args.op,'review pull')
    return cli('review','pull','--page',pageId)
  })
  await page.addInitScript(() => {window.__TAURI__ = {core:{invoke:window.desktopRead}}})
}

async function library(page) {
  const {sources,entries} = read(join(root,'packages/design-knowledge/extended.json'))
  await page.locator('[data-library-panel=design]').click()
  await page.locator('[data-design-detail]').waitFor()
  assert.equal(await page.locator('[data-design-source] option:not([value=""])').count(),sources.length)
  const summary = await page.locator('.library .summary [role=status]').innerText()
  assert.deepEqual(summary.match(/\d+/g),[String(entries.length),String(sources.length)])
  await page.locator('[data-library-panel=components]').click()
  await page.locator('[data-upstream-group=patterns]').click()
  await page.locator('[data-upstream-select=SortableTable]').click()
  await page.locator('.library th[aria-sort=ascending] button').click()
  await page.locator('.library th[aria-sort=descending]').waitFor()
}

async function inspect(page,url,{id,route,regions}) {
  await page.goto(url+'/#'+route)
  const view = page.locator('[data-page="'+id+'"]')
  await view.waitFor()
  if (id==='connect') {
    await view.locator('#project-page').waitFor()
    const clients = await view.locator('[data-slot=clients]').boundingBox()
    const diagnostics = await view.locator('[data-slot=diagnostics]').boundingBox()
    assert.ok(clients.height>0 && diagnostics.height>0 && clients.y+clients.height<=diagnostics.y)
  }
  if (id==='studio') await view.locator('[data-move="clients"]').waitFor()
  if (id==='review') {
    await view.locator('.studio-canvas[data-viewport-width="1280"]').waitFor()
    await view.locator('[data-review-status=open]').filter({hasText:message}).waitFor()
    assert.ok(await view.locator('#note').isVisible())
  }
  const rows = await view.locator(':scope > .ui-row').evaluateAll(elements => elements.map(row => ({
    slots:[...row.children].map(el => el.dataset.slot),
    spans:[...row.children].map(el => getComputedStyle(el).gridColumnStart),
    grid:[...row.children].map(el => el.style.getPropertyValue('--desk')).join('+'),
    columns:row.style.getPropertyValue('--ui-cols'),
    tracks:getComputedStyle(row).gridTemplateColumns.split(' ').length,
  })))
  assert.deepEqual(rows,regions.main.map(({grid,blocks,columns}) => ({
    slots:blocks.map(block => block.id),spans:blocks.map(block => columns?'auto':'span '+block.span),
    grid,columns:columns?.join(' ') ?? '',tracks:columns?.length ?? 12,
  })))
  if (id==='library') {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),id)
    await library(page)
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth),id)
}

async function render(project,doc) {
  const {workspace} = project
  const executablePath = [
    process.env.UI_MANAGER_BROWSER,
    join(process.env['ProgramFiles(x86)'] ?? '','Microsoft/Edge/Application/msedge.exe'),
    join(process.env.ProgramFiles ?? '','Google/Chrome/Application/chrome.exe'),
  ].find(file => file && existsSync(file))
  await build({root:workspace,logLevel:'error',build:{outDir:'../../dist'}})
  const server = await preview({root:workspace,configFile:false,logLevel:'error',build:{outDir:'../../dist'},
    preview:{host:'127.0.0.1',port:0,cors:false}})
  let browser
  try {
    browser = await chromium.launch({executablePath,headless:true})
    const page = await browser.newPage({viewport:{width:1280,height:800}})
    const errors = []
    page.on('pageerror',error => errors.push(error.message))
    page.on('console',msg => {if (msg.type()==='error') errors.push(msg.text())})
    page.setDefaultTimeout(15000)
    const url = 'http://127.0.0.1:'+server.httpServer.address().port
    await page.route('**/*',r => new URL(r.request().url()).origin===url?r.continue():r.abort())
    await attach(page,project,doc)
    for (const entry of doc.pages) await inspect(page,url,entry)
    assert.deepEqual(errors,[])
  } finally {
    await Promise.all([browser?.close(),server.close()])
  }
}

test('desktop rebuild, Studio reorder, review, seven production routes, CLI/stdio parity and undo',async t => {
  const project = desktop(t), {cli,studio,workspace} = project
  const before = digest(workspace)
  assert.equal(cli('build').build,'ok')
  assert.deepEqual(digest(workspace),before)
  assert.deepEqual(cli('build').changed,[])
  assert.deepEqual(digest(workspace),before)
  passed(cli('check','--all'),'cli')
  assert.deepEqual(digest(workspace),before)
  for (const id of ids) assert.ok(before['src/views/'+id[0].toUpperCase()+id.slice(1)+'View.vue'])
  const applied = apply(studio,changed(studio('read')))
  const edited = verifyEdit(workspace,before)
  const doc = read(join(workspace,brief))
  assert.deepEqual(doc.pages.map(p => p.id),ids)
  assert.deepEqual(doc.appShell.navigation.map(n=>[n.route,n.group]),[
    ['/connect','工作流'],['/studio','工作流'],['/agent','工作流'],['/library','资产库'],['/sources','资产库'],['/settings','系统'],
  ])
  for (const page of doc.pages) {
    assert.ok(page.regions.main.flatMap(row=>row.blocks).every(b=>b.label?.trim()))
    if(page.id!=='review')assert.equal(doc.appShell.navigation.find(n=>n.route===page.route).label,page.title)
  }
  const [connect,studioPage,,libraryPage,,,reviewPage] = doc.pages.map(p => p.regions.main)
  assert.deepEqual(connect.slice(0,2).map(row => row.blocks[0].id),['clients','diagnostics'])
  assert.deepEqual(studioPage[0].blocks.map(block => block.id),['tree','stage','properties'])
  assert.deepEqual([studioPage[0].grid,studioPage[0].columns.length],['3+6+3',3])
  assert.deepEqual(libraryPage.map(row => row.grid),['12','12'])
  assert.deepEqual(libraryPage.map(row => row.blocks[0].id),['library-header','knowledge-library'])
  assert.deepEqual(doc.pages.filter(p=>p.id==='studio' || p.id==='review').map(p=>p.layoutMode),['workbench','workbench'])
  assert.equal(reviewPage[0].grid,'3+6+3')
  assert.deepEqual(reviewPage[0].columns,studioPage[0].columns)
  for(const [row] of [studioPage,reviewPage])assert.deepEqual([row.tabletGrid,row.mobileGrid],['12','12'])
  assert.deepEqual(reviewPage[0].blocks.map(block => block.id),['tree','stage','properties'])
  const reviewId = annotate(cli)
  const report = parity(project,doc.pages,edited)
  await render(project,doc)
  resolveNote(cli,reviewId,report)
  assert.deepEqual(digest(workspace),edited)
  apply(studio,{base:applied.revision,undo:true},true)
  assert.deepEqual(digest(workspace),before)
})
