import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { join } from 'node:path'
import { root } from './workbench.fixture.mjs'

function desktop(){
  const recentProjects=['UI-Manager','Portal','Dashboard'].map((name,i)=>({name,key:String(i+1).repeat(32)}))
  const checks={cli:true,mcp:true,layout:true,project:true,writable:true,lock:true}
  const skillStatus={codex:'new',dshApp:'new',claude:'new',opencode:'new',repository:'UI-Manager'}
  const pages=[{id:'connect',title:'项目工作区',route:'/connect'},{id:'agent',title:'连接 Agent',route:'/agent'}]
  const open=({key,name})=>({id:key,name,ready:true,pages,revision:'a'.repeat(64),gate:'L2',target:'vue3'})
  let project=null
  window.calls=[]
  const noop=async()=>{}
  window.__TAURI__={window:{getCurrentWindow:()=>({label:'main',minimize:noop,toggleMaximize:noop,close:noop,startDragging:noop,
    isMaximized:async()=>false,isFocused:async()=>true})},core:{async invoke(name,args={}){
    window.calls.push([name,args])
    if(name==='desktop_set_locale')return
    if(name==='desktop_status')return {appVersion:'test',updates:'unconfigured',project,recentProjects}
    if(name==='project_reopen')return project=open(recentProjects.find(row=>row.key===args.key))
    if(name==='project_forget')return recentProjects.splice(recentProjects.findIndex(row=>row.key===args.key),1)
    if(name==='project_choose')return null
    if(name==='workspace_doctor')return {kind:'doctor',checks,skillStatus}
    if(name==='project_review')return {page:args.payload.pageId,rows:[],rev:project.revision}
    if(name==='project_cli'||name==='project_mcp'){
      const drive='X:'
      return {command:drive+'/Tools/ui-manager'+(name==='project_mcp'?'-mcp':'')+'.exe',args:['--workspace-dir',drive+'/Projects/Demo']}
    }
    if(name!=='project_skill_preview')throw Error(name)
    const client=args.client
    const folder={dsh:'.dsh',opencode:'.opencode',claude:'.claude',codex:'.agents'}[client]
    const scope=args.workspace==='app'
      ? {kind:'app',workspaceName:'desktop',appName:'desktop',appRelative:'.',gitRoot:'unknown',appGit:false}
      : {kind:'parent',workspaceName:'UI-Manager',appName:'desktop',appRelative:'./apps/desktop',gitRoot:'parent',appGit:false}
    const files=['SKILL.md','references/browser-verification.md'].map(file=>({
      path:folder+'/skills/ui-manager/'+file,state:'new',content:'--workspace-dir ./apps/desktop',sha256:'b'.repeat(64),
    }))
    return {client,state:'new',scope,files,revision:'a'.repeat(64)}
  }}}
}

async function workspace(t){
  const server=await preview({configFile:join(root,'apps/desktop/vite.config.mjs'),preview:{host:'127.0.0.1',port:0}})
  t.after(()=>server.close())
  const browser=await chromium.launch({executablePath:process.env.UI_MANAGER_BROWSER || (process.platform==='win32'?join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'):undefined),headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.addInitScript(desktop)
  await page.goto(server.resolvedUrls.local[0]+'#/connect')
  return page
}
test('recent project switcher sends only keys and respects the native folder choice',async t=>{
  const page=await workspace(t)
  await page.locator('[data-forget]').last().click()
  await page.waitForFunction(()=>document.querySelectorAll('[data-reopen]').length===2)
  await page.locator('[data-reopen]').first().click()
  const switcher=page.locator('.switch-project')
  await switcher.press('Enter')
  const menu=page.locator('#recent-projects')
  await menu.locator('[data-reopen]').first().focus()
  assert(await menu.evaluate(el=>el.matches(':popover-open') && el.contains(document.activeElement)))
  await page.keyboard.press('Escape')
  assert.equal(await menu.evaluate(el=>el.matches(':popover-open')),false)
  assert(await switcher.evaluate(el=>document.activeElement===el))
  await switcher.click()
  await page.locator('#recent-projects [data-reopen]').last().click()
  await switcher.filter({hasText:'Portal'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>calls.filter(([op])=>op==='project_reopen').map(row=>row[1])),[{key:'1'.repeat(32)},{key:'2'.repeat(32)}])
  await switcher.click()
  await page.getByText('选择其他项目文件夹…').click()
  await page.locator('[data-project-cancelled]').waitFor()
  assert.deepEqual(await page.evaluate(()=>calls.find(([op])=>op==='desktop_set_locale')[1]),{locale:'zh'})
  await page.locator('.settings-open').click()
  await page.getByRole('radio',{name:'English',exact:true}).check()
  assert.deepEqual(await page.evaluate(()=>calls.filter(([op])=>op==='desktop_set_locale').at(-1)[1]),{locale:'en'})
})
test('project checks default to all pages and selected workspace paths stay relative',async t=>{
  const page=await workspace(t)
  await page.locator('[data-reopen]').first().click()
  await page.locator('.switch-project').waitFor()
  await page.locator('[data-connect-agent]').click()
  const scope=page.locator('[data-agent-page]')
  assert.equal(await scope.inputValue(),'all')
  assert.equal(await page.locator('#project-checks').count(),0)
  assert.equal(await page.locator('input[name=skill-client]').count(),5)
  for(const [client,path] of Object.entries({codex:'.agents',dsh:'.dsh',claude:'.claude',opencode:'.opencode'})){
    await page.locator('[name=skill-client][value='+client+']').check()
    await page.locator('[data-install-skill]').click()
    await page.locator('[data-skill-confirm]').waitFor()
    const app=await page.locator('.skill-entry').innerText()
    assert(app.includes('desktop/'+path+'/skills/ui-manager/'))
    assert.equal(app.includes('DSH'),client==='dsh')
    await page.locator('[data-dsh-choose]').click()
    await page.locator('[data-skill-confirm]').waitFor()
    const note=await page.locator('.skill-entry').innerText()
    assert(note.includes('UI-Manager/'+path+'/skills/ui-manager/'))
    assert.equal(note.includes('DSH'),client==='dsh')
  }
  assert.equal(await page.locator('[data-agent-probe]').innerText(),'ui-manager check --all --json')
  await page.locator('[data-load-cli]').click()
  await page.locator('[data-hide-paths]').waitFor()
  assert.match(await page.locator('[data-agent-probe]').innerText(),/check .* --all --json$/)
  await page.locator('[name=agent-method][value=mcp]').check()
  await page.locator('[data-load-mcp]').click()
  const workflow=page.locator('[data-agent-workflow]')
  assert.match(await workflow.innerText(),/"all":true,"fix":false/)
  await scope.selectOption('agent')
  assert.equal(await workflow.count(),0)
  await page.locator('[data-load-mcp]').click()
  assert.match(await workflow.innerText(),/"pageId":"agent"/)
})
