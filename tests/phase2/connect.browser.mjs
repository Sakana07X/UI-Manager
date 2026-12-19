import { fixture,attachProject,rendererBuild } from '../phase4/workbench.fixture.mjs'
import assert from 'node:assert/strict'
import {evidenceDir} from '../phase4/binding-batch.browser.mjs'
import {existsSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {createServer, preview} from 'vite'

const root = resolve(import.meta.dirname,'../..')
const configFile = join(root,'apps/desktop/vite.config.mjs')
const executablePath = [
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(path => path && existsSync(path))

async function exercise(browser, production) {
  const server = production ? await preview({configFile,build:rendererBuild,preview:{port:53173}})
    : await createServer({configFile,server:{port:53173}})
  let cleanup
  const isolated=fixture({after(fn){cleanup=fn}})
  try {
    if (!production) await server.listen()
    const {port} = server.httpServer.address()
    const url = 'http://127.0.0.1:' + port
    const page = await browser.newPage({viewport:{width:1240,height:850}})
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(12000)
    const doctor = () => page.waitForResponse(response => response.url() === url + '/__ui-manager/doctor')
    const {events}=await attachProject(page,isolated,{selected:false,setup:true,doctorUrl:true})
    await page.goto(url+'/#/studio')
    await page.locator('[data-project-next]').filter({hasText:/页面工作台/}).waitFor()
    await page.goto(url+'/#/connect')
    await page.locator('[data-project-state=empty]').waitFor()
    assert.deepEqual(events,[])
    assert.equal(await page.locator('.checks').count(),0)
    const choose=page.locator('[data-choose-project]')
    await page.evaluate(()=>{
      window.copyStub={writeText:async value=>{window.copied=value}}
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:window.copyStub})
      const invoke=window.__TAURI__.core.invoke
      const answers=['cancel','invalid']
      let reject=true
      let consent=false
      window.previews=0
      window.mcpRequests=0
      window.cliRequests=0
      window.__TAURI__.core.invoke=async(name,args)=>{
        if(name==='project_skill_preview')window.previews++
        if(name==='project_choose' && answers.length){
          if(answers.shift()==='cancel')return null
          throw Error('NOT_PROJECT')
        }
        if(name==='project_setup' && reject){reject=false;throw Error('operation cancelled')}
        if(name==='project_cli'){
          window.cliRequests++
          return {command:"C:\\Tools O'Brien\\ui-manager.exe",args:['--workspace-dir',"D:\\Vue 项目's folder"]}
        }
        if(name==='project_mcp'){
          window.mcpRequests++
          if(!consent){consent=true;throw Error('operation cancelled')}
          return {command:"C:\\Tools O'Brien\\ui-manager-mcp.exe",args:['--workspace-dir',"D:\\Vue 项目's folder"]}
        }
        return invoke(name,args)
      }
    })
    await choose.click()
    await page.locator('[data-project-cancelled]').waitFor()
    await choose.click()
    await page.locator('.project-error').waitFor()
    assert.deepEqual(events,[])
    await choose.click()
    await page.locator('[data-project-state=setup]').waitFor()
    assert.deepEqual(events.map(row=>row[0]),['project_choose'])
    assert.equal(await page.locator('.checks').count(),0)
    await page.locator('[data-project-setup]').press('Enter')
    await page.locator('[data-project-cancelled]').waitFor()
    assert.ok(await page.locator('[data-project-setup]').evaluate(el=>document.activeElement===el))
    assert.equal(await page.locator('.checks').count(),0)
    assert.deepEqual(events.map(row=>row[0]),['project_choose'])
    const initial = doctor()
    await page.locator('[data-project-setup]').click()
    const data = await (await initial).json()
    assert.ok(await page.locator('.project-home h1').evaluate(el=>document.activeElement===el&&window.scrollY===0))
    assert.equal(data.kind,'doctor')
    assert.deepEqual(Object.keys(data).sort(),['checks','kind'])
    assert.equal(data.checks.layout,true)
    await page.getByTestId('doctor-status').getByText(/只读检查/).waitFor()
    assert.equal(await page.locator('dd.pass').count(),5)
    const options = page.getByRole('group',{name:'项目页面'})
    assert.equal(await options.getByRole('button').count(),7)
    const search = page.getByRole('searchbox',{name:'筛选页面'})
    await page.locator('.design-intent textarea').fill('首页交接草稿')
    await search.fill('no such page')
    assert.equal(await page.locator('[data-copy-handoff],.design-intent').count(),0)
    await page.getByRole('button',{name:'清空筛选'}).click()
    assert.equal(await page.locator('.design-intent textarea').inputValue(),'首页交接草稿')
    await search.fill('/review')
    assert.equal(await page.locator('[data-copy-handoff],.design-intent').count(),0)
    assert.equal(await options.getByRole('button').count(),1)
    await search.press('Enter')
    assert.equal(await page.locator('.design-intent textarea').evaluate(el=>el===document.activeElement),true)
    await page.locator('[data-copy-handoff]:enabled').waitFor()
    await page.locator('.design-intent textarea').fill('保持原有交互与快捷键')
    await page.locator('#project-page summary').press('Enter')
    const instructions=await page.locator('#project-page pre').innerText()
    assert.match(instructions,/保持原有交互与快捷键/)
    assert.match(instructions,/ui-manager context --page review --json/)
    assert(!instructions.includes('orders-list'))
    assert.match(instructions,/workspaceDir.*pageId.*review/)
    assert.match(instructions,/review_pull/)
    assert.match(instructions,/UI-Manager CLI \+ Skill[\s\S]+ui-manager check --page review --json[\s\S]+仅在没有终端时.*MCP stdio/)
    assert.match(instructions,/PATH/)
    assert(!instructions.includes("O'Brien"))
    await page.locator('[data-copy-handoff]').click()
    assert.equal(await page.evaluate(()=>window.copied),instructions)
    await page.locator('.copy-state[data-result=copied]').waitFor()
    await page.locator('#project-page summary').press('Enter')
    await page.setViewportSize({width:375,height:667})
    await page.evaluate(()=>window.scrollTo(0,0))
    const action=await page.locator('[data-copy-handoff]').boundingBox()
    assert.ok(action.y+action.height<=667,'handoff button should fit a narrow first screen')
    const checks=page.locator('#project-checks')
    assert.ok(await checks.isHidden())
    await page.locator('.expand-checks').press('Enter')
    await checks.waitFor()
    await page.locator('.expand-checks').press('Enter')
    assert.ok(await checks.isHidden())
    await search.clear()
    await page.locator('[data-project-page=studio]').click()
    await page.locator('[data-copy-handoff]:enabled').waitFor()
    assert.equal(await page.locator('.design-intent textarea').inputValue(),'')
    await page.locator('[data-project-page=review]').click()
    assert.equal(await page.locator('.design-intent textarea').inputValue(),'保持原有交互与快捷键')
    await page.setViewportSize({width:320,height:690})
    const theme=page.locator('[data-appearance-toggle]')
    assert.match(await theme.getAttribute('aria-label'),/当前浅色.*切换到深色/)
    await theme.click()
    assert.match(await theme.getAttribute('aria-label'),/当前深色.*切换到浅色/)
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const refreshed = doctor()
    await page.getByRole('button',{name:'重新诊断'}).click()
    assert.equal((await refreshed).status(),200)
    await page.route('**/__ui-manager/doctor', route => route.fulfill({status:503,body:'{}'}))
    await page.getByRole('button',{name:'重新诊断'}).click()
    await page.getByText(/诊断不可用/).waitFor()
    assert.equal(await page.locator('dd.pass').count(),0)
    await page.unroute('**/__ui-manager/doctor')
    await page.getByRole('button',{name:'重新诊断'}).click()
    await page.getByText(/只读检查/).waitFor()
    const trigger=page.locator('[data-connect-agent]')
    const help=page.locator('#agent-setup')
    const external=help.locator('[data-agent-external=unverified]')
    assert.equal(await page.locator('.expert-details').count(),0)
    await trigger.press('Enter')
    const safety=help.locator('.boundaries')
    await safety.locator('summary').waitFor()
    assert.equal(await safety.evaluate(el=>el.open),false)
    assert.deepEqual(await help.locator('.step-card h2').evaluateAll(nodes=>nodes.map(node=>node.innerText[0])),['1','2','3'])
    await safety.locator('summary').press('Enter')
    await external.waitFor()
    assert.match(await help.innerText(),/UI-Manager CLI \+ Skill[\s\S]*Playwright CLI 只用于浏览器验收/)
    assert.equal(await help.locator('[data-agent-cli]').textContent(),'已找到程序')
    assert.equal(await help.locator('[data-agent-config],[data-agent-mcp]').count(),0)
    assert.equal(await help.locator('[data-agent-skill]').innerText(),'未检查')
    assert.equal(await help.locator('[data-agent-ready]').innerText(),'待确认路径')
    const progress=help.locator('[data-agent-progress]')
    assert.match(await progress.innerText(),/1\/3/)
    assert.equal(await page.locator('[data-agent-page]').inputValue(),'all')
    await help.locator('[data-copy-first]').click()
    assert.match(await page.evaluate(()=>window.copied),/不要修改文件。 ui-manager check --all --json$/)
    assert.doesNotMatch(await page.evaluate(()=>window.copied),/O'Brien|Vue 项目/)
    await page.locator('[data-agent-page]').selectOption('review')
    assert.equal(await page.locator('[data-agent-page]').inputValue(),'review')
    await help.locator('[data-agent-probe]').filter({hasText:'ui-manager context --page review --json'}).waitFor()
    await help.locator('[data-copy-first]').click()
    assert.match(await page.evaluate(()=>window.copied),/不要修改文件。 ui-manager context --page review --json$/)
    assert.doesNotMatch(await page.evaluate(()=>window.copied),/O'Brien|Vue 项目/)
    assert.equal(await help.locator('[data-agent-settings],[data-copy-probe]').count(),0)
    assert.equal(await page.evaluate(()=>window.mcpRequests),0)
    const stdio=help.getByRole('radio',{name:/MCP stdio/})
    const viaCli=help.getByRole('radio',{name:/CLI \+ Skill/})
    await stdio.check()
    assert.equal(await help.locator('[data-agent-cli],[data-agent-skill]').count(),0)
    assert.equal(await help.locator('[data-agent-mcp]').innerText(),'未确认')
    assert.equal(await help.locator('[data-agent-ready]').innerText(),'待生成配置')
    assert.equal(await help.locator('[data-agent-config]').innerText(),'未生成')
    assert.match(await progress.innerText(),/0\/3/)
    assert.match(await safety.innerText(),/仅在没有终端时使用 MCP stdio[\s\S]*check\(fix=true\)[\s\S]*review_resolve[\s\S]*按范围只读调用 check 或 context/)
    assert.equal(await help.locator('[data-agent-settings]').count(),0)
    assert.equal(await page.evaluate(()=>window.mcpRequests),0)
    await help.locator('[data-load-mcp]').click()
    await help.locator('[data-path-error]').filter({hasText:/取消/}).waitFor()
    assert.equal(await help.locator('[data-agent-settings],[data-show-cli],[data-project-cli]').count(),0)
    assert.equal(await help.locator('[data-agent-config]').textContent(),'未生成')
    await viaCli.check()
    assert.equal(await help.locator('[data-agent-cli]').textContent(),'已找到程序')
    assert.match(await help.locator('[data-agent-probe]').innerText(),/^ui-manager context --page review --json$/)
    await help.locator('[data-load-cli]').click()
    await help.locator('[data-copy-probe]').waitFor()
    assert.equal(await help.locator('[data-agent-config],[data-agent-mcp]').count(),0)
    assert.equal(await help.locator('[data-agent-ready]').innerText(),'已生成含路径命令')
    assert.match(await progress.innerText(),/2\/3/)
    assert.equal(await help.locator('[data-agent-cli]').textContent(),'程序已核验')
    assert.deepEqual(await page.evaluate(()=>[window.cliRequests,window.mcpRequests]),[1,1])
    assert.equal(await help.locator('[data-project-cli]').count(),0)
    const args=['--workspace-dir',"D:\\Vue 项目's folder"]
    const exe="C:\\Tools O'Brien\\ui-manager-mcp.exe"
    const expected=['context','review pull','binding status','check'].map(op =>
      "& 'C:\\Tools O''Brien\\ui-manager.exe' "+op+" --workspace-dir 'D:\\Vue 项目''s folder' --page review --json")
    await help.locator('[data-copy-first]').click()
    assert.ok((await page.evaluate(()=>window.copied)).endsWith(expected[0]))
    await help.locator('[data-copy-probe]').click()
    assert.equal(await page.evaluate(()=>window.copied),expected[0])
    await help.locator('[data-show-cli]').press('Enter')
    const cli=await help.locator('[data-project-cli]').innerText()
    assert.deepEqual(cli.split('\n'),expected)
    await help.getByRole('button',{name:'复制含本机路径的命令'}).click()
    assert.equal(await page.evaluate(()=>window.copied),cli)
    await stdio.check()
    assert.equal(await help.locator('[data-agent-config]').innerText(),'未生成')
    assert.equal(await help.locator('[data-agent-mcp]').innerText(),'未确认')
    assert.doesNotMatch(await help.innerText(),/O'Brien|Vue 项目/)
    assert.equal(await help.locator('[data-agent-settings]').count(),0)
    await help.locator('[data-load-mcp]').click()
    await help.locator('[data-mcp-approved]').waitFor()
    assert.match(await progress.innerText(),/3\/3/)
    assert.equal(await help.locator('[data-agent-ready]').innerText(),'已就绪可复制')
    assert.equal(await help.locator('[data-agent-config]').textContent(),'已生成，未写入客户端')
    assert.equal(await help.locator('[data-agent-mcp]').textContent(),'程序已核验')
    assert.deepEqual(JSON.parse(await help.locator('[data-agent-settings]').textContent()).mcpServers['ui-manager'],{command:exe,args})
    await help.getByRole('radio',{name:'TOML'}).check()
    await help.getByRole('button',{name:'复制项目配置'}).click()
    assert.equal(await page.evaluate(()=>window.copied),'[mcp_servers.ui-manager]\ncommand = '+JSON.stringify(exe)+'\nargs = '+JSON.stringify(args))
    await help.getByRole('button',{name:'复制 MCP 工作流'}).click()
    const mcp=await page.evaluate(()=>window.copied)
    assert.match(mcp,/tools\/list.*context[\s\S]+workspaceDir.*pageId.*review/)
    assert(!mcp.includes('ui-manager context')&&!mcp.includes('Playwright'))
    assert.equal(await external.textContent(),'外部客户端未验证')
    assert(!/已连接|连接成功/.test(await help.innerText()))
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.locator('[data-agent-page]').selectOption('studio')
    assert.equal(await help.locator('[data-agent-settings],[data-agent-workflow],[data-hide-paths]').count(),0)
    assert.equal(await help.locator('[data-agent-config]').textContent(),'未生成')
    assert.doesNotMatch(await help.innerText(),/O'Brien|Vue 项目/)
    await viaCli.check()
    assert.match(await help.locator('[data-agent-probe]').innerText(),/--page studio --json/)
    assert.equal(await help.locator('[data-project-cli]').count(),0)
    await viaCli.press('Escape')
    await help.waitFor({state:'detached'})
    assert(await trigger.evaluate(el=>el===document.activeElement))
    assert(!await page.evaluate(()=>JSON.stringify(localStorage).includes("O'Brien")))
    assert.equal(await page.evaluate(()=>window.mcpRequests),2)
    const settings=page.locator('.settings-open')
    const settingsPage=page.locator('[data-page=settings]')
    await settings.press('Enter')
    await settingsPage.getByRole('switch',{name:'专家模式'}).press('Space')
    await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
    await settingsPage.waitFor({state:'hidden'})
    await page.setViewportSize({width:1240,height:850})
    await settings.press('Enter')
    await settingsPage.getByRole('radio',{name:'English',exact:true}).check()
    await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
    await settingsPage.waitFor({state:'hidden'})
    await trigger.press('Enter')
    await safety.locator('summary').press('Enter')
    assert.match(await help.innerText(),/UI-Manager CLI \+ Skill[\s\S]*Playwright CLI is for browser testing only/)
    assert.equal(await external.textContent(),'External client unverified')
    assert.equal(await help.locator('[data-agent-config]').count(),0)
    await stdio.check()
    assert.equal(await help.locator('[data-agent-config]').textContent(),'Not generated')
    assert.equal(await page.evaluate(()=>window.previews),0)
    assert.match(await help.innerText(),/Use MCP stdio only without a terminal/)
    await stdio.press('Escape')
    await page.locator('[data-copy-handoff]:enabled').click()
    assert.match(await page.evaluate(()=>window.copied),/CLI \+ Skill[\s\S]+ui-manager context --page review --json[\s\S]+Only without a terminal.*MCP stdio/)
    await page.goto(url+'/#/studio')
    const copyPage=page.getByRole('button',{name:'Copy page command',exact:true})
    await copyPage.click()
    assert.match(await page.evaluate(()=>window.copied),/CLI \+ Skill[\s\S]+ui-manager context --page [\w-]+ --json[\s\S]+Only without a terminal.*MCP stdio/)
    if(production){
      // A clipboard denial is not a studio read error. Preserve unsynced changes
      // and make the exact same command available without a new native request.
      const expected=await page.evaluate(()=>window.copied)
      await page.locator('[data-inspector=theme]').click()
      const group=page.getByRole('group',{name:'Density',exact:true})
      const density=group.locator('input:checked')
      const altered=(await density.inputValue())==='compact'?'comfortable':'compact'
      await group.locator('input[value="'+altered+'"]').check()
      await page.getByText('Unsynced draft',{exact:true}).first().waitFor()
      const traces=[]
      const folder=production&&evidenceDir()
      for(const [mode,width] of [['denied',1240],['absent',375]]){
        await page.setViewportSize({width,height:850})
        await page.evaluate(mode=>{
          window.copied=''
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:mode==='absent'?undefined:{
            writeText:async()=>{throw new DOMException('Synthetic clipboard denial','NotAllowedError')}
          }})
        },mode)
        const count=events.length
        await copyPage.press('Enter')
        const report=await page.evaluate(expected=>{
          const el=document.querySelector('[data-page-handoff]')
          return {
            reload:document.body.innerText.includes('Reload and discard edits'),
            manual:!!el?.readOnly&&el.value===expected,
            selected:el===document.activeElement&&el.selectionStart===0&&el.selectionEnd===el.value.length,
            rawError:/Synthetic clipboard denial|Cannot read properties/.test(document.body.innerText),
            staleSuccess:document.body.innerText.includes('Page command copied.'),
            draft:document.body.innerText.includes('Unsynced draft')
          }
        },expected)
        traces.push({mode,...report})
        assert.equal(await density.inputValue(),altered)
        assert.equal(events.length,count)
        assert.equal(await page.evaluate(()=>window.copied),'')
        if(folder)await page.screenshot({path:join(folder,'en-'+width+'-handoff-'+mode+'.png')})
      }
      assert.deepEqual(traces,['denied','absent'].map(mode=>({
        mode,reload:false,manual:true,selected:true,rawError:false,staleSuccess:false,draft:true
      })))
      await page.evaluate(()=>{
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:window.copyStub})
      })
      await copyPage.press('Enter')
      assert.equal(await page.evaluate(()=>window.copied),expected)
      assert.equal(await page.locator('[data-page-handoff]').count(),0)
      assert.equal(await density.inputValue(),altered)
      // A late clipboard response must not restore the previous command or
      // move focus away from the next page.
      await page.evaluate(()=>{
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
          writeText:()=>new Promise((_,reject)=>{window.rejectCopy=()=>reject(new Error('Late denial'))})
        }})
      })
      await copyPage.press('Enter')
      const another=page.locator('[data-studio-page-option]:not([aria-current="page"])').first()
      await another.press('Enter')
      await page.evaluate(()=>window.rejectCopy())
      assert.equal(await page.locator('[data-page-handoff]').count(),0)
      assert(await page.locator('.page-map [aria-current="page"]').evaluate(el=>document.activeElement===el))
      assert.doesNotMatch(await page.locator('.studio').innerText(),/Late denial|Clipboard unavailable|Page command copied\./)
      await settings.press('Enter')
      await settingsPage.getByRole('radio',{name:'中文',exact:true}).check()
      await page.locator('#primary-rail a[href$="/studio"]').press('Enter')
      await settingsPage.waitFor({state:'detached'})
      await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined})})
      await page.getByRole('button',{name:'复制交接指令',exact:true}).press('Enter')
      const manual=page.getByRole('textbox',{name:'页面交接指令',exact:true})
      assert.match(await manual.inputValue(),/有终端时[\s\S]+ui-manager context --page [\w-]+ --json[\s\S]+没有终端时.*MCP stdio/)
      assert(await manual.evaluate(el=>el===document.activeElement&&el.readOnly&&el.selectionEnd===el.value.length))
      assert.equal(await page.getByRole('button',{name:'重新读取并放弃草稿'}).count(),0)
      if(folder)await page.screenshot({path:join(folder,'zh-375-handoff.png')})
    }
    assert.equal(await page.evaluate(()=>window.mcpRequests),2)
    assert.deepEqual(errors,[])
    await page.close()
    console.log((production ? 'preview' : 'dev') + ': isolated project, explicit setup, page handoff, doctor retry, keyboard and narrow viewport passed')
  } finally {
    await server.close()
    cleanup()
  }
}
const browser = await chromium.launch({headless:true,executablePath})
try {
  await exercise(browser,false)
  await exercise(browser,true)
} finally {
  await browser.close()
}
