// Production Vue bundle; local CLI data. Simulates only the Tauri transport, never the user's app.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join, extname} from 'node:path'
import {test} from 'node:test'
import {chromium} from 'playwright-core'
import {build} from 'vite'
import {fixture, read, root} from './workbench.fixture.mjs'
import {openWorkspace,exerciseReadiness,exerciseCliStatus} from '../../apps/desktop/src-tauri/tests/handoff.mjs'
import {exercisePaths} from '../../apps/desktop/src-tauri/tests/paths.mjs'
import {exerciseSkill} from '../../apps/desktop/src-tauri/tests/skill.mjs'

const cli = join(root,'target/debug',process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
const executablePath = [process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '','Microsoft/Edge/Application/msedge.exe'),
].find(file => file && existsSync(file))

test('mode changes expose only technical detail and preserve project, page, draft and authority', async t => {
  const fixture=prepare(t)
  const {page,errors,origin}=await bundle(t)
  const {project,contexts,doctor,workspace,home,before,digest}=fixture
  const {mcp,settings}=await transport(page,project,contexts,doctor,workspace)
  const ui=controls(page)
  await page.goto(origin+'/#/connect')
  const key=await choose(ui,project)
  await expert(ui,project,key,contexts)
  await exerciseReadiness(page)
  await exercisePaths(page,'zh',project.pages.map(p=>p.id))
  await approve(ui,key,settings)
  verifyTransport(t,mcp,workspace,home,key,contexts)
  await switchProject(ui,settings)
  await languages(ui,project)
  assert.deepEqual(digest(),before)
  assert.deepEqual(errors,[])
})

function prepare(t){
  const {workspace,home,digest} = fixture(t,'packages/target-vue3/example')
  const before = digest()
  const run = (...args) => JSON.parse(execFileSync(cli,[...args,'--workspace-dir',workspace,'--json'],
    {encoding:'utf8',windowsHide:true,timeout:30000,env:{...process.env,UI_MANAGER_HOME:home}}))
  const brief = read(join(workspace,'.ui-manager.json'))
  const lock = read(join(workspace,'.ui-manager/lock.json'))
  const project = {
    id:'isolated-project',ready:true,name:brief.projectName,target:brief.target,gate:brief.gateLevel,
    revision:before['.ui-manager.json'],pages:brief.pages.map(({id,title,route})=>({id,title,route})),
    lock:{present:true,sha256:before['.ui-manager/lock.json'],assetCount:lock.assets.length,targetVersion:lock.target.version},
  }
  const contexts = Object.fromEntries(project.pages.map(({id})=>[id, run('context','--page',id)]))
  const doctor = run('doctor')
  return {project,contexts,doctor,workspace,home,before,digest}
}
async function bundle(t){
  const built = await build({configFile:join(root,'apps/desktop/vite.config.mjs'),logLevel:'error',build:{write:false}})
  const files = new Map(built.output.map(f=>['/'+f.fileName,f.type === 'chunk' ? f.code : f.source]))
  assert(files.has('/index.html'))
  const browser = await chromium.launch({headless:true,executablePath})
  t.after(()=>browser.close())
  const page = await browser.newPage({viewport:{width:1280,height:800}})
  const origin='http://127.0.0.1:4173'
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(8000)
  const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.svg':'image/svg+xml'}
  await page.route('**/*', route=>{
    const url = new URL(route.request().url())
    const key = url.pathname==='/' ? '/index.html' : url.pathname
    if(url.origin!==origin || !files.has(key)) {
      errors.push('Unexpected resource: '+key)
      return route.abort()
    }
    return route.fulfill({contentType:mime[extname(key)],body:Buffer.from(files.get(key))})
  })
  return {page,errors,origin}
}
async function transport(page,project,contexts,doctor,workspace){
  const mcp=join(root,'target/debug/ui-manager-mcp.exe')
  const settings={command:process.platform==='win32'?mcp:'C:\\Tools\\ui-manager-mcp.exe',
    args:['--workspace-dir',process.platform==='win32'?workspace:'D:\\test']}
  await page.addInitScript(({project,contexts,doctor,settings})=>{
    let selected=null,approved=false
    const events = window.probeEvents = []
    window.__TAURI__={core:{async invoke(name,args={}){
      if(name==='desktop_set_locale')return
      events.push([name,args.op])
      if(name==='desktop_status')return {appVersion:'test',sourceId:'ABC123DEF456',project:selected,updates:'unconfigured',activity:{events:[],usage:null}}
      if(name==='project_choose')return selected=selected?{...project,id:'second',name:'Project B'}:project
      if(!selected || args.projectId!==selected.id)throw Error('Wrong session')
      if(name==='project_cli')return {...settings,command:settings.command.replace('-mcp.exe','.exe')}
      if(name==='project_mcp'){
        if(approved)return new Promise(resolve=>{window.lateApproval=()=>resolve(settings)})
        approved=true
        return settings
      }
      if(name==='workspace_doctor')return {kind:'doctor',checks:{...doctor.checks,...window.localChecks,
        ...(window.cliUnverified?{cli:false}:{})},skillStatus:window.localSkills}
      if(name==='project_review' && args.op==='context')return contexts[args.payload.pageId]
      throw Error('Unexpected command '+name)
    }}}
  },{project,contexts,doctor,settings})
  return {mcp,settings}
}
function controls(page){
  const events = () => page.evaluate(()=>window.probeEvents.filter(([name])=>name!=='desktop_status'))
  const settingsPage=page.locator('[data-page=settings]')
  const preference=settingsPage.getByRole('switch',{name:'专家模式'})
  async function expertMode(enabled){
    await page.locator('.settings-open').press('Enter')
    await page.locator('[data-source-id]').waitFor()
    assert.equal(await page.locator('[data-source-id]').innerText(),'ABC123DEF456')
    if(await preference.isChecked()!==enabled)await preference.press('Space')
    assert.equal(await preference.isChecked(),enabled)
    await openWorkspace(page)
    await settingsPage.waitFor({state:'hidden'})
  }
  const panel = page.locator('.expert-details')
  const note = page.locator('.design-intent textarea')
  const agent=page.locator('[data-connect-agent]')
  const setup=page.locator('#agent-setup')
  return {page,events,settingsPage,preference,expertMode,panel,note,agent,setup}
}
async function choose({page,events,panel,agent,setup,expertMode},project){
  await page.locator('[data-project-state=empty]').waitFor()
  assert.equal(await page.locator('.rail-tools button').count(),1)
  assert.equal(await panel.count(),0)
  await agent.press('Enter')
  await setup.locator('[data-agent-inactive]').waitFor()
  assert.equal(await setup.locator('[data-load-mcp]').count(),0)
  await openWorkspace(page)
  await expertMode(true)
  await panel.waitFor()
  assert.equal(await panel.locator('[data-cli],[data-decisions],.digest').count(),0)
  assert.deepEqual(await events(),[])
  await expertMode(false)
  await page.locator('[data-choose-project]').click()
  await page.locator('[data-project-state=ready]').waitFor()
  await page.locator('[data-copy-handoff]:enabled').waitFor()
  await page.getByText(/只读检查/).waitFor()
  const key = project.pages.at(-1).id
  const choice=page.locator('[data-project-page="'+key+'"]')
  await choice.click()
  await page.locator('[data-copy-handoff]:enabled').waitFor()
  return key
}
async function expert({page,events,preference,expertMode,panel,note,agent,setup},project,key,contexts){
  const choice=page.locator('[data-project-page="'+key+'"]')
  const text='Keep this unsaved note'
  await note.fill(text)
  const prior=await events()
  assert.equal(await page.locator('.copy-sample').count(),0)
  await expertMode(true)
  await panel.waitFor()
  assert.equal(await panel.locator('.digest').textContent(),project.lock.sha256)
  const data=JSON.parse(await panel.locator('[data-decisions]').textContent())
  assert.equal(data.page,key)
  assert.equal(data.rev,contexts[key].rev)
  assert.deepEqual(data.rows,contexts[key].rows)
  assert(!Object.hasOwn(data,'task'))
  assert((await panel.locator('[data-cli]').textContent()).includes('ui-manager check --page '+key+' --json'))
  assert.equal(await panel.locator('#agent-setup').count(),0)
  await agent.press('Enter')
  await setup.getByRole('radio',{name:/MCP stdio/}).check()
  assert.equal(await setup.locator('[data-agent-settings]').count(),0)
  assert.equal(await setup.locator('[data-agent-config]').textContent(),'未生成')
  await setup.getByRole('radio',{name:/MCP stdio/}).press('Escape')
  await agent.waitFor()
  await page.locator('.settings-open').click()
  assert(await preference.isChecked())
  await preference.press('Space')
  await openWorkspace(page)
  await panel.waitFor({state:'detached'})
  assert.equal(await page.locator('.rail-tools [aria-pressed]').count(),0)
  assert.equal(await note.inputValue(),text)
  assert.equal(await choice.getAttribute('aria-pressed'),'true')
  await expertMode(true)
  await panel.waitFor()
  assert.deepEqual(await events(),prior)
  assert(prior.every(([name,op])=>name==='project_choose'||name==='workspace_doctor'||(name==='project_review'&&op==='context')))
  await preferences(page,panel,text,project)
}
async function preferences(page,panel,text,project){
  await page.setViewportSize({width:375,height:800})
  for(const summary of await panel.locator('summary').all())await summary.click()
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const prefs=await page.evaluate(()=>localStorage.getItem('ui-manager:workbench:v1'))
  assert.equal(JSON.parse(prefs).expert,true)
  for(const value of [text,project.id,project.revision,project.lock.sha256])assert(!prefs.includes(value))
}
async function approve({page,agent,setup},key,settings){
  // Native confirmation is simulated; paths and CLI/MCP replies are checked using fixed local binaries.
  await agent.press('Enter')
  assert.equal(await page.locator('[data-agent-page]').inputValue(),'all')
  assert.equal(await page.locator('#project-checks').count(),0)
  await page.locator('[data-agent-page]').selectOption(key)
  await page.locator('[data-load-cli]').click()
  const probe = page.locator('[data-agent-probe]')
  await page.locator('[data-copy-probe]').waitFor()
  const quote = path => "'" + path.replaceAll("'","''") + "'"
  assert.equal(await probe.textContent(), '& '+quote(settings.command.replace('-mcp.exe','.exe'))+
    ' context --workspace-dir '+quote(settings.args[1])+' --page '+key+' --json')
  await setup.getByRole('radio',{name:/MCP stdio/}).check()
  assert.equal(await setup.locator('[data-agent-settings]').count(),0)
  await setup.locator('[data-load-mcp]').click()
  const output=JSON.parse(await setup.locator('[data-agent-settings]').textContent()).mcpServers['ui-manager']
  assert.deepEqual(output,settings)
  const parameters=JSON.parse((await setup.locator('[data-agent-workflow]').textContent()).split('\n')[1])
  assert.deepEqual(parameters,{workspaceDir:settings.args[1],pageId:key})
}
function verifyTransport(t,mcp,workspace,home,key,contexts){
  if (process.platform==='win32') {
    // Never execute renderer-provided strings. Use allowlisted test binaries after exact equality checks.
    const version='2025-11-25'
    const input=[
      {id:1,method:'initialize',params:{protocolVersion:version,capabilities:{},clientInfo:{name:'test',version:'1'}}},
      {method:'notifications/initialized'},
      {id:2,method:'tools/list'},
      {id:3,method:'tools/call',params:{name:'context',arguments:{workspaceDir:workspace,pageId:key}}},
      {id:4,method:'tools/call',params:{name:'context',arguments:{workspaceDir:home,pageId:key}}},
    ].map(item=>JSON.stringify({jsonrpc:'2.0',...item})).join('\n')+'\n'
    const response=execFileSync(mcp,['--workspace-dir',workspace],{
      input,encoding:'utf8',cwd:workspace,windowsHide:true,timeout:30000,env:{...process.env,UI_MANAGER_HOME:home},
    }).trim().split(/\r?\n/).map(line=>JSON.parse(line))
    assert.equal(response[0].result.protocolVersion,version)
    assert(response[1].result.tools.some(tool=>tool.name==='context'))
    assert.equal(response[2].result.isError,false)
    for (const field of ['page','view','rows','rev']) assert.deepEqual(response[2].result.structuredContent[field],contexts[key][field])
    assert.equal(response[3].error.message,'Workspace not registered')
    t.diagnostic('Isolated CLI and real stdio tools/list + context agree; other workspace refused')
  }
}
async function switchProject({page,events,panel,preference,setup},settings){
  await setup.getByRole('radio',{name:'TOML'}).check()
  assert.match(await setup.locator('[data-agent-settings]').textContent(),/mcp_servers.ui-manager/)
  assert.equal(await setup.locator('[data-agent-external]').textContent(),'外部客户端未验证')
  await setup.locator('[data-hide-paths]').click()
  assert(!(await setup.innerText()).includes(settings.args[1]))
  await setup.locator('[data-load-mcp]').click()
  await page.waitForFunction(()=>typeof window.lateApproval==='function')
  await page.locator('[data-choose-project]').click()
  await page.locator('.switch-project').filter({hasText:'Project B'}).waitFor()
  await page.evaluate(()=>window.lateApproval())
  assert.equal(await setup.locator('[data-agent-config]').count(),0)
  await setup.getByRole('radio',{name:/MCP stdio/}).check()
  assert.equal(await setup.locator('[data-agent-config]').textContent(),'未生成')
  assert(!(await setup.innerText()).includes(settings.args[1]))
  assert(!await page.evaluate(path=>[localStorage,sessionStorage].some(s=>Object.values(s).some(value=>value.includes(path))),settings.args[1]))
  assert.equal((await events()).filter(([op])=>op==='project_mcp').length,2)
  await openWorkspace(page)
  await page.reload()
  await panel.waitFor()
  await page.locator('.settings-open').press('Enter')
  assert(await preference.isChecked())
  await openWorkspace(page)
  await page.locator('[data-choose-project]').press('Enter')
  await page.getByText(/只读检查/).waitFor()
}
async function languages({page,settingsPage,agent,setup},project){
  await exerciseSkill(page,'zh')
  await exerciseCliStatus(page,'zh')
  await page.locator('.settings-open').press('Enter')
  await settingsPage.getByRole('radio',{name:'English',exact:true}).check()
  await openWorkspace(page)
  await settingsPage.waitFor({state:'hidden'})
  await page.setViewportSize({width:375,height:710})
  await exercisePaths(page,'en',project.pages.map(p=>p.id))
  await exerciseSkill(page,'en')
  await exerciseCliStatus(page,'en')
  await agent.press('Enter')
  assert.ok(await setup.getByRole('radio',{name:/DeepSeek Harness/}).isChecked())
  await page.locator('[data-choose-project]').press('Enter')
  await page.locator('.switch-project').filter({hasText:'Project B'}).waitFor()

  assert.ok(await setup.getByRole('radio',{name:'Codex',exact:true}).isChecked())
  await setup.getByRole('radio',{name:/DeepSeek Harness/}).check()
  await openWorkspace(page)
  await page.reload()
  await page.locator('[data-project-state=empty]').waitFor()
  await page.locator('[data-choose-project]').press('Enter')
  await page.locator('[data-project-state=ready]').waitFor()
  await agent.press('Enter')
  assert.ok(await setup.getByRole('radio',{name:'Codex',exact:true}).isChecked())
}
