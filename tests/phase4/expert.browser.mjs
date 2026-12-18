// Production Vue bundle; local CLI data. Simulates only the Tauri transport, never the user's app.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join, extname} from 'node:path'
import {test} from 'node:test'
import {chromium} from 'playwright-core'
import {build} from 'vite'
import {fixture, read, root} from './workbench.fixture.mjs'
import {evidenceDir} from './binding-batch.browser.mjs'

const cli = join(root,'target/debug',process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
const executablePath = [process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '','Microsoft/Edge/Application/msedge.exe'),
].find(file => file && existsSync(file))

async function openWorkspace(page) {
  await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
  await page.locator('[data-connect-agent]').waitFor()
}

test('mode changes expose only technical detail and preserve project, page, draft and authority', async t => {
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
  const mcp=join(root,'target/debug/ui-manager-mcp.exe')
  const settings={command:process.platform==='win32'?mcp:'C:\\Tools\\ui-manager-mcp.exe',
    args:['--workspace-dir',process.platform==='win32'?workspace:'D:\\test']}
  await page.addInitScript(({project,contexts,doctor,settings})=>{
    let selected=null,approved=false
    const events = window.probeEvents = []
    window.__TAURI__={core:{async invoke(name,args={}){
      events.push([name,args.op])
      if(name==='desktop_status')return {appVersion:'test',sourceId:'ABC123DEF456',project:selected,updates:'unconfigured',activity:{events:[],usage:null}}
      if(name==='project_choose')return selected=selected?{...project,id:'second',name:'Project B'}:project
      if(selected && args.projectId===selected.id){
        if(name==='project_cli')return {...settings,command:settings.command.replace('-mcp.exe','.exe')}
        if(name==='project_mcp'){
          if(approved)return new Promise(resolve=>{window.lateApproval=()=>resolve(settings)})
          approved=true
          return settings
        }
        if(name==='workspace_doctor')return {kind:'doctor',checks:{...doctor.checks,...window.localChecks,
          ...(window.cliUnverified?{cli:false}:{})},skillStatus:window.localSkills}
        if(name==='project_review' && args.op==='context')return contexts[args.payload.pageId]
      }
      throw Error('Unexpected command '+name)
    }}}
  },{project,contexts,doctor,settings})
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
  await page.goto(origin+'/#/connect')
  await page.locator('[data-project-state=empty]').waitFor()
  assert.equal(await page.locator('.rail-tools button').count(),1)
  assert.equal(await panel.count(),0)
  const agent=page.locator('[data-connect-agent]')
  const setup=page.locator('#agent-setup')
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
  await page.setViewportSize({width:375,height:800})
  for(const summary of await panel.locator('summary').all())await summary.click()
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const prefs=await page.evaluate(()=>localStorage.getItem('ui-manager:workbench:v1'))
  assert.equal(JSON.parse(prefs).expert,true)
  for(const value of [text,project.id,project.revision,project.lock.sha256])assert(!prefs.includes(value))
  await exerciseReadiness(page)
  await exercisePaths(page,'zh',project.pages.map(p=>p.id))
  // Native confirmation is simulated; paths and CLI/MCP replies are checked using fixed local binaries.
  await agent.press('Enter')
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
  assert.deepEqual(digest(),before)
  assert.deepEqual(errors,[])
})

async function exerciseReadiness(page){
  const panel=page.locator('#agent-setup')
  const agent=page.locator('[data-connect-agent]')
  const progress=panel.locator('[data-agent-progress]')
  const recheck=async (mcp,skills)=>{
    await page.evaluate(([mcp,skills])=>{window.localChecks={mcp};window.localSkills=skills},[mcp,skills])
    await page.getByRole('button',{name:'重新诊断'}).press('Enter')
    await page.locator('#project-checks.settled').waitFor({state:'attached'})
  }
  await agent.press('Enter')
  await panel.waitFor()
  await page.keyboard.press('Tab')
  const cli=panel.getByRole('radio',{name:/CLI \+ Skill/})
  assert.ok(await cli.evaluate(el=>el.matches(':focus-visible')))
  await page.keyboard.press('ArrowRight')
  assert.ok(await panel.getByRole('radio',{name:/MCP stdio/}).isChecked())
  await page.keyboard.press('ArrowLeft')
  assert.ok(await cli.isChecked())
  await recheck(true,{codex:'exact',dshApp:'new'})
  assert.equal(await panel.locator('[data-agent-skill]').innerText(),'已安装')
  assert.match(await progress.innerText(),/2\/3/)
  await panel.getByRole('radio',{name:/DeepSeek Harness/}).check()
  assert.equal(await panel.locator('[data-agent-skill]').innerText(),'未安装')
  assert.match(await progress.innerText(),/1\/3/)
  await recheck(false,{codex:'exact',dshApp:'conflict'})
  assert.equal(await panel.locator('[data-agent-skill]').innerText(),'需核对')
  await panel.getByRole('radio',{name:'Codex',exact:true}).check()
  await panel.getByRole('radio',{name:/MCP stdio/}).check()
  assert.equal(await panel.locator('[data-agent-mcp]').innerText(),'核验未通过')
  await recheck(true)
  assert.equal(await panel.locator('[data-agent-mcp]').innerText(),'已找到程序')
  assert.equal(await panel.locator('[data-agent-config]').innerText(),'未生成')
  assert.match(await progress.innerText(),/1\/3/)
  await recheck()
  assert.equal(await panel.locator('[data-agent-mcp]').innerText(),'未确认')
  assert.equal(await panel.locator('[data-agent-settings]').count(),0)
  assert.ok(await page.evaluate(()=>window.probeEvents.every(([name])=>!['project_cli','project_mcp','project_skill_preview'].includes(name))))
  await openWorkspace(page)
}

// The CLI inventory flag covers both a missing binary and a failed integrity check.
async function exerciseCliStatus(page,lang){
  const trigger=page.locator('[data-connect-agent]')
  const label=page.locator('[data-agent-cli]')
  const again=page.getByRole('button',{name:lang==='zh'?'重新诊断':'Run again',exact:true})
  await page.evaluate(()=>window.cliUnverified=true)
  await again.press('Enter')
  await trigger.press('Enter')
  await label.waitFor()
  await label.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  const folder=evidenceDir()
  if(folder)await page.screenshot({path:join(folder,'cli-check-'+lang+'.png'),animations:'disabled'})
  assert.equal(await label.innerText(),lang==='zh'?'未找到或核验失败':'Missing or verification failed',
    'A failed CLI integrity check does not prove the executable is absent')
  assert.equal(await page.locator('[data-agent-mcp]').count(),0)
  await page.getByRole('radio',{name:/MCP stdio/}).check()
  assert.equal(await page.locator('[data-agent-mcp]').innerText(),lang==='zh'?'未确认':'Not checked')
  await page.getByRole('radio',{name:/CLI \+ Skill/}).check()
  await page.evaluate(()=>window.cliUnverified=false)
  await again.press('Enter')
  await label.filter({hasText:/已找到程序|Program found/}).waitFor()
  await openWorkspace(page)
}

// No native clipboard, client, or command execution. The only output is a
// single explicit request. A denied write must leave that exact line selected.
async function singleHandoff(page,kind,expected,lang){
  const area=page.locator('[data-handoff="'+kind+'"]')
  const copy=area.getByRole('button')
  const line=area.locator('code')
  const status=area.getByRole('status')
  assert.equal(await copy.count(),1,kind+' needs one keyboard-accessible copy action')
  assert.match(await copy.innerText(),/复制|Copy/)
  assert.equal(await line.textContent(),expected)
  assert.doesNotMatch(expected,/[\r\n]/)
  const before=await page.evaluate(()=>{
    const previous=Object.getOwnPropertyDescriptor(navigator,'clipboard')
    const mock=window.handoffProbe={writes:[],restore:()=>Object.defineProperty(navigator,'clipboard',previous)}
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{
      if(mock.deny)throw Error('clipboard denied')
      mock.writes.push(text)
    }}})
    return [window.pathProbe?.calls.length,window.skillFixture?.calls.length,window.probeEvents.filter(([name])=>name!=='desktop_status').length]
  })
  try{
    await page.locator(kind==='dsh'?'[data-skill-state]':kind==='first'?'[data-hide-paths]':'[data-show-cli]').focus()
    await page.keyboard.press('Tab')
    assert.ok(await copy.evaluate(el=>document.activeElement===el))
    await page.keyboard.press('Enter')
    await status.filter({hasText:/已复制|Copied/}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.handoffProbe.writes),[expected])
    for(const denied of ['denied','missing']){
      await page.evaluate(mode=>{
        window.handoffProbe.deny=true
        if(mode==='missing')Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined})
      },denied)
      await copy.press('Space')
      await status.filter({hasText:/Ctrl\+C/}).waitFor()
      assert.ok(await line.evaluate(el=>document.activeElement===el))
      assert.equal(await page.evaluate(()=>getSelection()?.toString()),expected)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      const folder=evidenceDir()
      if(folder&&denied==='denied'){
        await line.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
        await page.screenshot({path:join(folder,'copy-'+kind+'-'+lang+'.png'),animations:'disabled'})
      }
    }
    assert.deepEqual(await page.evaluate(()=>window.handoffProbe.writes),[expected])
    assert.deepEqual(await page.evaluate(()=>[window.pathProbe?.calls.length,window.skillFixture?.calls.length,
      window.probeEvents.filter(([name])=>name!=='desktop_status').length]),before,'Copy must not trigger native requests')
  }finally{await page.evaluate(()=>{window.handoffProbe.restore();delete window.handoffProbe})}
}

async function refreshLocal(page,lang){
  const calls=()=>page.evaluate(()=>({
    paths:window.pathProbe?.calls.length,skills:window.skillFixture?.calls.length,
    commands:window.probeEvents.map(([name])=>name).filter(name=>name!=='desktop_status')
  }))
  const before=await calls()
  await page.getByRole('button',{name:lang==='zh'?'重新诊断':'Run again',exact:true}).press('Enter')
  await page.locator('#project-checks.settled').waitFor({state:'attached'})
  before.commands.push('workspace_doctor')
  assert.deepEqual(await calls(),before,'Only the explicit diagnostic request is allowed')
}

async function revokeMcp(page,lang,setup,checkHidden){
  const recheck=async mcp=>{
    await page.evaluate(mcp=>window.localChecks={mcp},mcp)
    await refreshLocal(page,lang)
  }
  assert.match(await setup.locator('[data-agent-workflow]').innerText(),/Local sample/)
  for(const delayed of [false,true]){
    if(delayed){
      await page.evaluate(()=>window.pathProbe.mode='later')
      await setup.locator('[data-load-mcp]').press('Enter')
      await page.waitForFunction(()=>typeof window.pathProbe.finish==='function')
    }
    const requests=await page.evaluate(()=>window.pathProbe.calls.length)
    await recheck(false)
    await checkHidden()
    if(delayed)await page.evaluate(()=>{window.pathProbe.finish();delete window.pathProbe.finish})
    await setup.locator('[data-load-mcp]:enabled').waitFor()
    assert.match(await setup.locator('[data-agent-mcp]').innerText(),/核验未通过|Verification failed/)
    assert.match(await setup.locator('[data-agent-config]').innerText(),/未生成|Not generated/)
    assert.match(await setup.locator('[data-agent-ready]').innerText(),/待生成配置|Awaiting configuration/)
    assert.match(await setup.locator('[data-agent-progress]').innerText(),/0\/3/)
    await checkHidden()
    await recheck(true)
    await checkHidden()
    assert.equal(await page.evaluate(()=>window.pathProbe.calls.length),requests)
  }
  await page.evaluate(()=>delete window.localChecks)
}

// Synthetic paths only. Native approvals normally verify the requested executable independently.
async function exercisePaths(page,lang,ids){
  const agent=page.locator('[data-connect-agent]')
  const setup=page.locator('#agent-setup')
  const pathButton=setup.locator('[data-load-cli],[data-load-mcp]')
  const asCli=setup.getByRole('radio',{name:/CLI \+ Skill/})
  const asMcp=setup.getByRole('radio',{name:/MCP stdio/})
  const mode=next=>page.evaluate(next=>window.pathProbe.mode=next,next)
  const panel=setup.locator('.authorization')
  const folder=evidenceDir()
  await page.evaluate(()=>{
    const native=window.__TAURI__.core
    const call=native.invoke
    const previous=Object.getOwnPropertyDescriptor(navigator,'clipboard')
    const stub=window.pathProbe={calls:[],copies:[],mode:'cli-only',restore:()=>{
      native.invoke=call
      if(previous)Object.defineProperty(navigator,'clipboard',previous)
      else delete navigator.clipboard
    }}
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{stub.copies.push(text)}}})
    native.invoke=async(name,args={})=>{
      if(!['project_cli','project_mcp'].includes(name))return call(name,args)
      stub.calls.push([name,Object.keys(args)])
      const cli=name==='project_cli'
      const response={command:cli?'C:\\Verified CLI\\ui-manager.exe':'C:\\Separate tools\\ui-manager-mcp.exe',args:['--workspace-dir','D:\\Local sample']}
      if(stub.mode==='later')return new Promise(resolve=>{stub.finish=()=>resolve(response)})
      if(stub.mode==='cancel')throw Error('operation cancelled')
      if(stub.mode==='mcp-only'?cli:!cli)throw Error('DEPENDENCY')
      if(stub.mode==='invalid')return {...response,command:'C:\\Separate tools\\ui-manager-mcp.exe'}
      if(stub.mode==='args')return {...response,args:[...response.args,'--extra']}
      return response
    }
  })
  const checkHidden=async()=>{
    assert.equal(await setup.locator('[data-copy-probe],[data-project-cli],[data-agent-workflow],[data-agent-settings],[data-hide-paths],[data-handoff="binding"]').count(),0)
    assert.doesNotMatch(await setup.innerText(),/Verified CLI|Local sample|Separate tools/)
  }
  const initial=await page.locator('[data-project-page][aria-pressed="true"]').getAttribute('data-project-page')
  await agent.press('Enter')
  // Give the permission-boundary test a real client change regardless of the earlier navigation test.
  await setup.getByRole('radio',{name:'Codex',exact:true}).check()
  const inspect=async scenario=>{
    await mode(scenario)
    await pathButton.press('Enter')
    await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    if(folder)await page.screenshot({path:join(folder,'paths-'+lang+'-'+scenario+'.png'),animations:'disabled'})
    return {requested:await page.evaluate(()=>window.pathProbe.calls.at(-1)[0]),
      fullCli:await setup.locator('[data-copy-probe]').count(),
      mcpRows:await setup.locator('[data-agent-config],[data-agent-mcp]').count()}
  }
  const valid=await inspect('cli-only')
  const first=await setup.locator('[data-handoff="first"] code').textContent()
  assert.match(first,/PowerShell.*context.*--page /)
  await singleHandoff(page,'first',first,lang)
  await singleHandoff(page,'binding',"& 'C:\\Verified CLI\\ui-manager.exe' binding status --workspace-dir 'D:\\Local sample' --page "+initial+" --json",lang)
  assert.equal(await setup.locator('[data-project-cli]').count(),0)
  if(valid.fullCli)await setup.locator('[data-hide-paths]').click()
  const broken=await inspect('mcp-only')
  const none=lang==='zh'?'未生成':'Not generated'
  assert.deepEqual({valid,broken},{
    valid:{requested:'project_cli',fullCli:1,mcpRows:0},
    broken:{requested:'project_cli',fullCli:0,mcpRows:0},
  },'CLI must not depend on or borrow approval from the MCP executable')
  assert.ok(await pathButton.evaluate(el=>el===document.activeElement))
  assert.match(await setup.locator('[data-path-error]').innerText(),/ui-manager\.exe/)
  assert.doesNotMatch(await setup.locator('[data-path-error]').innerText(),/ui-manager-mcp/)
  await checkHidden()
  await asMcp.check()
  assert.equal(await setup.locator('[data-agent-config]').innerText(),none)
  assert.equal(await setup.locator('[data-path-error]').count(),0)
  await setup.locator('[data-load-mcp]').press('Enter')
  assert.match(await setup.locator('[data-agent-settings]').innerText(),/Separate tools/)
  await asCli.check()
  await checkHidden()
  for(const scenario of ['invalid','args','cancel']){
    await mode(scenario)
    await setup.locator('[data-load-cli]').press('Enter')
    await setup.locator('[data-path-error]').waitFor()
    await checkHidden()
    if(scenario==='cancel')assert.match(await setup.locator('[data-path-error]').innerText(),/取消|cancel/i)
  }
  await mode('cli-only')
  await pathButton.press('Enter')
  assert.match(await setup.locator('[data-agent-probe]').innerText(),/Verified CLI/)
  assert.ok(await setup.locator('[data-hide-paths]').evaluate(el=>el===document.activeElement))
  await setup.getByRole('radio',{name:/DeepSeek Harness/}).check()
  await checkHidden()
  await pathButton.press('Enter')
  assert.match(await setup.locator('[data-handoff="first"] code').textContent(),/^\/ui-manager .*Verified CLI.*Local sample/)
  await setup.getByRole('radio',{name:/手动配置|Manual setup/}).check()
  await checkHidden()
  await pathButton.press('Enter')
  await asMcp.check()
  await checkHidden()
  await pathButton.press('Enter')
  assert.match(await setup.locator('[data-path-error]').innerText(),/ui-manager-mcp\.exe/)
  await asCli.check()
  // A later CLI integrity failure must revoke earlier command text, not the
  // independent MCP grant. The clipboard here is an in-memory array only.
  const recheck=async failed=>{
    const prior=await page.evaluate(value=>{
      window.cliUnverified=value
      return window.pathProbe.calls.length
    },failed)
    await page.getByRole('button',{name:lang==='zh'?'重新诊断':'Run again',exact:true}).press('Enter')
    await page.locator('#project-checks.settled > div:has([data-check="cli"]) dd.'+(failed?'warn':'pass')).waitFor({state:'attached'})
    assert.equal(await page.evaluate(()=>window.pathProbe.calls.length),prior,'Doctor must not request path access')
  }
  const cliState=setup.locator('[data-agent-cli]')
  const failedLabel=lang==='zh'?'未找到或核验失败':'Missing or verification failed'
  await mode('cli-only')
  await pathButton.press('Enter')
  await setup.locator('[data-show-cli]').press('Enter')
  await setup.locator('[data-project-cli]').waitFor()
  const probeText=await setup.locator('[data-agent-probe]').innerText()
  await setup.locator('[data-copy-probe]').press('Enter')
  assert.deepEqual(await page.evaluate(()=>window.pathProbe.copies),[probeText])
  await recheck(false)
  assert.equal(await setup.locator('[data-project-cli]').count(),1,'A successful recheck must not revoke the CLI grant')
  await recheck(true)
  await cliState.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  if(folder)await page.screenshot({path:join(folder,'cli-recheck-'+lang+'.png'),animations:'disabled'})
  assert.equal(await cliState.innerText(),failedLabel,'A new failed CLI check supersedes earlier path approval')
  await checkHidden()
  assert.doesNotMatch(await setup.innerText(),/已复制含本机路径|Copied commands with local paths/)
  assert.deepEqual(await page.evaluate(()=>window.pathProbe.copies),[probeText])
  await recheck(false)
  await checkHidden()
  await mode('later')
  await pathButton.press('Enter')
  await page.waitForFunction(()=>typeof window.pathProbe.finish==='function')
  await recheck(true)
  await page.evaluate(()=>{window.pathProbe.finish();delete window.pathProbe.finish})
  await panel.locator('button:enabled').waitFor()
  assert.equal(await cliState.innerText(),failedLabel,'Delayed CLI approval must not restore stale paths')
  await checkHidden()
  await recheck(false)
  await checkHidden()
  await asMcp.check()
  await mode('mcp-only')
  await pathButton.press('Enter')
  const mcpConfig=await setup.locator('[data-agent-settings]').innerText()
  assert.match(mcpConfig,/Separate tools/)
  await recheck(true)
  assert.equal(await cliState.count(),0)
  assert.match(await setup.locator('[data-agent-mcp]').innerText(),/程序已核验|Executable verified/)
  assert.equal(await setup.locator('[data-agent-settings]').innerText(),mcpConfig)
  await recheck(false)
  assert.equal(await setup.locator('[data-agent-settings]').innerText(),mcpConfig)
  await revokeMcp(page,lang,setup,checkHidden)
  assert.deepEqual(await page.evaluate(()=>window.pathProbe.copies),[probeText])
  await asCli.check()
  await checkHidden()
  const next=ids.find(id=>id!==initial)
  await mode('later')
  await pathButton.press('Enter')
  await page.waitForFunction(()=>typeof window.pathProbe.finish==='function')
  assert.equal(await pathButton.isDisabled(),true)
  assert.equal(await panel.getAttribute('aria-busy'),'true')
  await page.locator('[data-agent-page]').selectOption(next)
  await page.evaluate(()=>window.pathProbe.finish())
  await checkHidden()
  await page.locator('[data-agent-page]').selectOption(initial)
  await checkHidden()
  assert.equal(await setup.locator('[data-path-error]').count(),0)
  assert.ok(!await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('Local sample')))
  assert.ok(await page.evaluate(()=>window.pathProbe.calls.every(([,keys])=>keys.join(',')==='projectId')))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await openWorkspace(page)
  await page.evaluate(()=>window.pathProbe.restore())
}

async function refreshSkill(page,lang,panel){
  const skill=panel.locator('[data-agent-skill]')
  const summary=panel.locator('[data-skill-state]')
  const progress=panel.locator('[data-agent-progress]')
  await panel.locator('[data-skill-close]').press('Enter')
  assert.match(await skill.innerText(),/已安装|Installed/)
  assert.match(await summary.innerText(),/已安装|installed in this app/)
  await panel.locator('[data-load-cli]').press('Enter')
  for(const state of ['conflict','new']){
    await panel.locator('[data-install-skill]').press('Enter')
    await panel.locator('[data-skill-plan][data-state=exact]').waitFor()
    assert.match(await progress.innerText(),/3\/3/)
    await page.evaluate(state=>window.localSkills.codex=state,state)
    await refreshLocal(page,lang)
    assert.equal(await panel.locator('[data-skill-plan]').count(),0)
    assert.match(await skill.innerText(),state==='conflict'?/需核对|Needs review/:/未安装|Not installed/)
    assert.match(await summary.innerText(),state==='conflict'?/有差异|differs/:/尚未安装|not installed/)
    assert.match(await progress.innerText(),/2\/3/)
  }
  await panel.locator('[data-hide-paths]').press('Enter')
}

// This checks the renderer with a synthetic native transport. No real client,
// project Skill directory or system clipboard is used.
async function exerciseSkill(page,lang) {
  const agent=page.locator('[data-connect-agent]')
  const panel=page.locator('#agent-setup')
  const open=panel.locator('[data-install-skill]')
  const confirm=panel.locator('[data-skill-confirm]')
  const status=panel.locator('[data-skill-state]')
  const review=s=>panel.locator('[data-skill-plan][data-state="'+s+'"]')
  const mode=m=>page.evaluate(value=>{window.skillFixture.mode=value},m)
  const writes=()=>page.evaluate(()=>window.skillFixture.calls.filter(([name])=>name==='project_skill_install'))
  await page.evaluate(()=>{
    window.localSkills={codex:'new',dshApp:'new'}
    const original=window.__TAURI__.core.invoke
    const mock=window.skillFixture={calls:[],mode:'new',clipboard:null}
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{mock.clipboard=text}}})
    window.__TAURI__.core.invoke=async(name,args={})=>{
      if(!['project_skill_preview','project_skill_install'].includes(name))return original(name,args)
      mock.calls.push([name,args])
      if(args.projectId!=='isolated-project')throw Error('Unexpected project')
      const {client}=args
      if(client==='dsh' && name==='project_skill_preview'){
        if(args.workspace==='choose'){
          if(mock.mode==='cancel-picker')throw Error('operation cancelled')
          if(mock.mode==='outside')throw Error('INVALID_DSH_WORKSPACE')
          mock.parent=mock.mode!=='same'
        } else if(args.workspace==='app')mock.parent=false
        else if(args.workspace!=='selected')throw Error('Missing workspace')
      }
      const parent=client==='dsh' && mock.parent
      const revision=(parent?'b':'a').repeat(64)
      if(name==='project_skill_install'){
        if(!['codex','dsh'].includes(client)||args.revision!==revision||args.workspace)throw Error('Wrong approval')
        if(mock.mode==='cancel')throw Error('operation cancelled')
        if(mock.mode==='stale')throw Error('STALE_REVISION')
        if(mock.mode==='unsafe')throw Error('CONFLICT')
        mock.mode='exact'
      }
      const state=client==='manual'?'manual':['exact','conflict'].includes(mock.mode)?mock.mode:'new'
      const base=client==='manual'?'ui-manager/':client==='dsh'&&mock.mode!=='wrong-client'?'.dsh/skills/ui-manager/':'.agents/skills/ui-manager/'
      const files=['SKILL.md','references/browser-verification.md'].map((file,i)=>({
        path:base+file,content:'Bundled file '+i,state,sha256:String(i).repeat(64),
      }))
      if(mock.mode==='invalid')files[0].path='unrelated.md'
      if(client!=='dsh'||mock.mode==='absent')return {client,state,revision,files}
      const scope=parent?{kind:'parent',appName:'repo',workspaceName:'workspace',appRelative:'./repo',gitRoot:'unknown',appGit:true}
        :{kind:'app',appName:'repo',workspaceName:'repo',appRelative:'.',gitRoot:'app',appGit:true}
      if(parent)files[0].content='Use managed application ./repo'
      if(mock.mode==='wrong-root')scope.appRelative='../different'
      if(mock.mode==='mislabeled')scope.workspaceName='unrelated'
      if(mock.mode==='wrong-readback'&&args.workspace==='selected')scope.workspaceName='other'
      return {client,state,revision,files,scope}
    }
  })
  await refreshLocal(page,lang)
  await agent.press('Enter')
  await open.waitFor()
  await panel.getByRole('radio',{name:'Codex',exact:true}).check()
  assert.match(await open.textContent(),/预览安装文件|Preview installation files/)
  assert.equal(await page.evaluate(()=>window.skillFixture.calls.length),0)
  await open.press('Enter')
  const skill=panel.locator('[data-agent-skill]')
  const pending=review('new')
  await pending.waitFor()
  assert.match(await skill.innerText(),/未安装|Not installed/)
  assert.equal(await pending.locator('summary').count(),2)
  assert.deepEqual(await pending.locator('summary').allTextContents(),
    ['SKILL.md','references/browser-verification.md'].map(file=>'.agents/skills/ui-manager/'+file))
  await pending.locator('summary').first().press('Enter')
  assert.equal(await pending.locator('pre').first().innerText(),'Bundled file 0')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.keyboard.press('Escape')
  await pending.waitFor({state:'detached'})
  assert.ok(await open.evaluate(el=>el===document.activeElement))
  await panel.getByRole('radio',{name:/手动配置|Manual setup/}).check()
  await panel.locator('[data-manual-skill]').press('Enter')
  const manual=review('manual')
  await manual.waitFor()
  assert.equal(await confirm.count(),0)
  await manual.locator('summary').last().press('Enter')
  await manual.locator('[data-copy-skill]').last().press('Enter')
  assert.equal(await page.evaluate(()=>window.skillFixture.clipboard),'Bundled file 1')
  await panel.getByRole('radio',{name:/MCP stdio/}).check()
  assert.equal(await open.count(),0)
  await panel.getByRole('radio',{name:/CLI \+ Skill/}).check()
  await mode('invalid')
  await open.press('Enter')
  await status.filter({hasText:/无法读取|unavailable/}).waitFor()
  assert.equal(await confirm.count(),0)
  await mode('conflict')
  await open.press('Enter')
  await review('conflict').waitFor()
  assert.match(await skill.innerText(),/需核对|Needs review/)
  assert.equal(await confirm.count(),0)
  assert.equal((await writes()).length,0)
  for(const [action,re] of [['cancel',/取消|Cancelled/],['stale',/变化|changed/],['unsafe',/目录|destination/],['new',/已安装并核对|Installed and verified/]]){
    await mode(action)
    await open.press('Enter')
    await confirm.press('Enter')
    await status.filter({hasText:re}).waitFor()
    assert.equal(await confirm.count(),0)
  }
  assert.match(await skill.innerText(),/已安装|Installed/)
  assert.match(await panel.locator('[data-agent-progress]').innerText(),/2\/3/)
  assert.equal((await writes()).length,4)
  assert.deepEqual(await page.evaluate(()=>window.skillFixture.calls.at(-1)),['project_skill_preview',{projectId:'isolated-project',client:'codex'}])
  await refreshSkill(page,lang,panel)
  await open.press('Enter')
  await review('exact').waitFor()
  assert.match(await status.innerText(),/无需重复安装|No installation needed/)
  assert.equal(await confirm.count(),0)
  assert.equal((await writes()).length,4)
  const dsh=panel.getByRole('radio',{name:/DeepSeek Harness/})
  await dsh.press('Space')
  assert.match(await skill.innerText(),/未安装|Not installed/)
  await panel.locator('[data-dsh-guide]').waitFor()
  const choose=panel.locator('[data-dsh-choose]')
  const request=panel.locator('[data-dsh-request]')
  const shortcut=panel.locator('[data-handoff="dsh"]')
  assert.equal(await shortcut.count(),0)
  const catalog=panel.locator('[data-dsh-catalog="unverified"]')
  const parent=panel.locator('[data-dsh-scope="parent"]')
  const same=panel.locator('[data-dsh-scope="app"]')
  assert.equal(await request.count(),0)
  assert.equal(await catalog.count(),1)
  assert.equal(await panel.locator('.skill-entry input:not([type="radio"])').count(),0)
  assert.match(await choose.innerText(),/选择 DSH 会话实际打开的工作区|Choose the workspace open in DSH/)
  assert.match(await panel.locator('[data-dsh-guide]').innerText(),/resources\/ui-manager\/SKILL.md/)
  assert.equal(await review('exact').count(),0)
  for(const invalid of ['wrong-client','absent','mislabeled','wrong-root']){
    await mode(invalid)
    await open.press('Enter')
    await status.filter({hasText:/无法读取|unavailable/}).waitFor()
    assert.equal(await confirm.count(),0)
    assert.equal(await request.count(),0)
  }
  await mode('conflict')
  await open.press('Enter')
  await review('conflict').waitFor()
  assert.equal(await confirm.count(),0)
  await mode('new')
  await open.press('Enter')
  await pending.waitFor()
  assert.deepEqual(await pending.locator('summary').allTextContents(),
    ['SKILL.md','references/browser-verification.md'].map(file=>'.dsh/skills/ui-manager/'+file))
  assert.equal((await writes()).length,4)
  await confirm.press('Enter')
  await review('exact').waitFor()
  assert.match(await status.innerText(),/DSH/)
  assert.deepEqual((await writes()).at(-1),['project_skill_install',{projectId:'isolated-project',client:'dsh',revision:'a'.repeat(64)}])
  assert.deepEqual(await page.evaluate(()=>window.skillFixture.calls.at(-1)),['project_skill_preview',{projectId:'isolated-project',client:'dsh',workspace:'selected'}])
  assert.equal((await writes()).length,5)
  assert.equal(await confirm.count(),0)
  assert.equal(await same.count(),1)
  assert.match(await panel.locator('.local-state').innerText(),/应用目录|App folder/)
  assert.match(await status.innerText(),/应用目录|App folder/)
  assert.equal(await catalog.count(),1)
  assert.match(await request.innerText(),/^\/ui-manager .+/)
  assert.match(await panel.locator('[data-dsh-destination]').innerText(),/^repo\/\.dsh\/skills\/ui-manager\/$/)
  await refreshLocal(page,lang)
  assert.equal(await same.count()+await request.count(),0)
  assert.match(await skill.innerText(),/未安装|Not installed/)
  assert.match(await status.innerText(),/尚未安装|not installed/)
  // Keyboard retry after dismissing a parent preview must reopen the picker, not the app root.
  const retryFolder=evidenceDir()
  await mode('new')
  for(const cancel of ['escape','button']){
    await choose.press('Enter')
    await parent.waitFor()
    if(cancel==='escape')await page.keyboard.press('Escape')
    else await panel.locator('[data-skill-close]').press('Enter')
    await parent.waitFor({state:'detached'})
    const opener=await page.evaluate(()=>document.activeElement?.matches('[data-dsh-choose]')?'choose':
      document.activeElement?.matches('[data-install-skill]')?'app':'other')
    if(retryFolder && cancel==='escape')await page.screenshot({path:join(retryFolder,'skill-retry-'+lang+'.png'),animations:'disabled'})
    const beforeRetry=await page.evaluate(()=>window.skillFixture.calls.length)
    await page.keyboard.press('Enter')
    const retry=await page.evaluate(start=>window.skillFixture.calls.slice(start).map(([name,args])=>[name,args.client,args.workspace]),beforeRetry)
    assert.deepEqual({cancel,opener,retry,writes:(await writes()).length-5},
      {cancel,opener:'choose',retry:[['project_skill_preview','dsh','choose']],writes:0},'DSH keyboard retry changed the workspace')
    await parent.waitFor()
    assert.equal(await request.count(),0)
    await page.keyboard.press('Escape')
    await parent.waitFor({state:'detached'})
  }
  await mode('same')
  await choose.press('Enter')
  await pending.waitFor()
  assert.equal(await same.count(),1)
  assert.equal(await request.count(),0)
  for(const [m,re] of [['cancel-picker',/取消|Cancelled/],['outside',/直属|immediate parent/]]){
    await mode(m)
    await choose.press('Enter')
    await status.filter({hasText:re}).waitFor()
    assert.equal(await confirm.count(),0)
    assert.equal(await same.count()+await parent.count(),0)
    if(m==='cancel-picker')assert.ok(await choose.evaluate(el=>el===document.activeElement))
    assert.equal((await writes()).length,5)
  }
  await mode('conflict')
  await choose.press('Enter')
  await review('conflict').waitFor()
  assert.equal(await confirm.count(),0)
  assert.equal(await request.count(),0)
  assert.equal(await shortcut.count(),0)
  assert.equal(await parent.count(),1)
  await mode('cancel')
  await choose.press('Enter')
  await pending.waitFor()
  assert.match(await confirm.innerText(),/workspace$/)
  assert.match(await parent.innerText(),/workspace[\s\S]+repo[\s\S]+\.\/repo/)
  assert.equal(await panel.locator('[data-dsh-destination]').innerText(),'workspace/.dsh/skills/ui-manager/')
  assert.match(await panel.locator('[data-dsh-git]').innerText(),/\.git/)
  assert.match(await pending.locator('pre').first().textContent(),/\.\/repo/)
  assert.equal((await writes()).length,5)
  await confirm.press('Enter')
  await status.filter({hasText:/取消|Cancelled/}).waitFor()
  assert.equal(await confirm.count(),0)
  assert.equal(await parent.count(),0)
  assert.equal(await request.count(),0)
  assert.ok(await choose.evaluate(el=>el===document.activeElement))
  await mode('new')
  await choose.press('Enter')
  await parent.waitFor()
  await confirm.press('Enter')
  await review('exact').waitFor()
  assert.equal(await parent.count(),1)
  assert.equal(await catalog.count(),1)
  assert.equal(await confirm.count(),0)
  assert.match(await request.innerText(),/^\/ui-manager .+/)
  assert.deepEqual((await writes()).at(-1),['project_skill_install',{projectId:'isolated-project',client:'dsh',revision:'b'.repeat(64)}])
  assert.deepEqual(await page.evaluate(()=>window.skillFixture.calls.slice(-3).map(([_,args])=>args.workspace??null)),['choose',null,'selected'])
  await refreshLocal(page,lang)
  assert.match(await panel.locator('.local-state').innerText(),/所选工作区|Selected workspace/)
  assert.match(await status.innerText(),/所选工作区|Selected workspace/)
  assert.match(await skill.innerText(),/已安装|Installed/)
  assert.equal(await parent.count(),1)
  assert.equal(await status.getAttribute('data-dsh-files'),'exact')
  assert.equal(await status.getAttribute('aria-describedby'),'dsh-external')
  assert.match(await catalog.innerText(),/请在 DSH 会话中核对是否已加载|Check in DSH that the Skill loaded/)
  assert.match(await panel.locator('[data-dsh-next]').innerText(),/workspace/)
  const id=await page.locator('[data-agent-page]').inputValue()
  const phrase=lang==='zh'?'/ui-manager 只读检查 '+id+' 的布局绑定':'/ui-manager Check only the saved source binding for '+id+' without edits'
  assert.equal(await panel.locator('[data-handoff="binding"]').count(),0)
  await singleHandoff(page,'dsh',phrase,lang)
  assert.equal(await catalog.count(),1)
  await shortcut.getByRole('button').press('Enter')
  await shortcut.getByRole('status').filter({hasText:/已复制|Copied/}).waitFor()
  const folder=evidenceDir()
  {
    for(const width of [375,768,1280]){
      await page.setViewportSize({width,height:800})
      await status.evaluate(el=>el.scrollIntoView({behavior:'instant',block:'start'}))
      if(folder)await page.screenshot({path:join(folder,'skill-'+lang+'-'+width+'.png'),animations:'disabled'})
      const distance=await page.evaluate(()=>Math.round(document.querySelector('[data-dsh-request]').getBoundingClientRect().bottom-
        document.querySelector('[data-skill-state]').getBoundingClientRect().top))
      assert.ok(distance>0&&distance<=320,'DSH next step too far from status: '+distance)
      assert.ok(await catalog.evaluate(el=>el.tabIndex<0&&getComputedStyle(el).cursor!=='pointer'&&el.getAttribute('role')!=='button'))
      assert.ok(await parent.evaluate((list,narrow)=>[...list.querySelectorAll('dt')].every(dt=>{
        const key=dt.getBoundingClientRect(),value=dt.nextElementSibling.getBoundingClientRect()
        return narrow?key.bottom<=value.top&&Math.abs(key.left-value.left)<1:key.right<=value.left
      }),width===375))
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      console.log('DSH file confirmation to next step height (CSS px)',lang,width,distance)
    }
    await page.setViewportSize({width:375,height:710})
  }
  await mode('wrong-readback')
  await panel.locator('[data-dsh-recheck]').press('Enter')
  await status.filter({hasText:/无法读取|unavailable/}).waitFor()
  assert.equal(await shortcut.count(),0)
  assert.equal(await request.count(),0)
  assert.equal(await confirm.count(),0)
  assert.equal((await writes()).length,7)
  assert.ok(await page.evaluate(()=>window.skillFixture.calls.every(([,args])=>Object.keys(args).every(key=>['workspace','projectId','client','revision'].includes(key)))))
  await panel.locator('.boundaries summary').press('Enter')
  assert.match(await panel.locator('[data-agent-external]').innerText(),/未验证|unverified/)
  assert.match(await panel.locator('[data-agent-cli]').innerText(),/已找到程序|Program found/)
  assert.equal(await panel.locator('[data-agent-config]').count(),0)
  await panel.getByRole('radio',{name:/MCP stdio/}).check()
  assert.match(await panel.locator('[data-agent-config]').innerText(),/未生成|Not generated/)
  await panel.getByRole('radio',{name:/CLI \+ Skill/}).check()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert(!await page.evaluate(()=>JSON.stringify(localStorage).includes('Bundled file')))
  // Only the chosen client survives temporarily. A reopened panel has no prior review or authority.
  const results={}
  for(const action of ['collapse','method','library']){
    await dsh.check()
    await mode('exact')
    await choose.press('Enter')
    await parent.waitFor()
    await request.waitFor()
    const count=await page.evaluate(()=>window.skillFixture.calls.length)
    if(action==='collapse'){
      await openWorkspace(page)
      await panel.waitFor({state:'detached'})
      await agent.press('Enter')
    }else if(action==='method'){
      await panel.getByRole('radio',{name:/MCP stdio/}).check()
      await panel.getByRole('radio',{name:/CLI \+ Skill/}).check()
    }else{
      await page.locator('#primary-rail a[href$="/library"]').press('Enter')
      await page.locator('[data-library-panel=design]').click()
      await page.locator('[data-design-entry]').first().waitFor()
      await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
      await agent.press('Enter')
    }
    await dsh.waitFor()
    results[action]={dsh:await dsh.isChecked(),calls:await page.evaluate(()=>window.skillFixture.calls.length)-count,
      stale:await panel.locator('[data-skill-plan],[data-dsh-files],[data-dsh-destination],[data-dsh-request],[data-dsh-scope],[data-skill-confirm],[data-hide-paths]').count()}
    assert.match(await status.innerText(),/尚未安装|not installed/i)
    assert.match(await panel.locator('.local-state').innerText(),/应用目录|App folder/)
    if(folder && action==='collapse'){
      await dsh.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await page.screenshot({path:join(folder,'skill-return-'+lang+'.png'),animations:'disabled'})
    }
  }
  const fresh={dsh:true,calls:0,stale:0}
  assert.deepEqual(results,{collapse:fresh,method:fresh,library:fresh},'Same project should remember only the selected Skill client')
  assert.equal((await writes()).length,7)
  assert.ok(!await page.evaluate(()=>/DeepSeek Harness|workspace\/\.dsh|["']dsh["']/i.test(JSON.stringify([localStorage,sessionStorage]))))
  await openWorkspace(page)
  assert.equal(await panel.count(),0)
  console.log(lang+': keyboard, project-local Skill preview, manual copy, cancel, conflict, stale, read-back and independent CLI state PASS')
}
