import assert from 'node:assert/strict'
import {join,win32} from 'node:path'
import {evidenceDir} from '../../../../tests/phase4/binding-batch.browser.mjs'
import {openWorkspace,refreshLocal,singleHandoff} from './handoff.mjs'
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
const paths={
  cli:win32.join('C:','Verified CLI','ui-manager.exe'),
  mcp:win32.join('C:','Separate tools','ui-manager-mcp.exe'),
  root:win32.join('D:','Local sample'),
}
async function mockPaths(page){
  await page.evaluate(paths=>{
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
      const response={command:cli?paths.cli:paths.mcp,args:['--workspace-dir',paths.root]}
      if(stub.mode==='later')return new Promise(resolve=>{stub.finish=()=>resolve(response)})
      if(stub.mode==='cancel')throw Error('operation cancelled')
      if(stub.mode==='mcp-only'?cli:!cli)throw Error('DEPENDENCY')
      if(stub.mode==='invalid')return {...response,command:paths.mcp}
      if(stub.mode==='args')return {...response,args:[...response.args,'--extra']}
      return response
    }
  },paths)
}
function pathControls(page,lang,ids,initial){
  const setup=page.locator('#agent-setup')
  const pathButton=setup.locator('[data-load-cli],[data-load-mcp]')
  const asCli=setup.getByRole('radio',{name:/CLI \+ Skill/})
  const asMcp=setup.getByRole('radio',{name:/MCP stdio/})
  const mode=next=>page.evaluate(next=>window.pathProbe.mode=next,next)
  const panel=setup.locator('.authorization')
  const folder=evidenceDir()
  const checkHidden=async()=>{
    assert.equal(await setup.locator('[data-copy-probe],[data-project-cli],[data-agent-workflow],[data-agent-settings],[data-hide-paths],[data-handoff="binding"]').count(),0)
    assert.doesNotMatch(await setup.innerText(),/Verified CLI|Local sample|Separate tools/)
  }
  const inspect=async scenario=>{
    await mode(scenario)
    await pathButton.press('Enter')
    await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    if(folder)await page.screenshot({path:join(folder,'paths-'+lang+'-'+scenario+'.png'),animations:'disabled'})
    return {requested:await page.evaluate(()=>window.pathProbe.calls.at(-1)[0]),
      fullCli:await setup.locator('[data-copy-probe]').count(),
      mcpRows:await setup.locator('[data-agent-config],[data-agent-mcp]').count()}
  }
  // A later CLI integrity failure must revoke earlier command text, not the
  // independent MCP grant. The clipboard here is an in-memory array only.
  const recheck=async failed=>{
    const prior=await page.evaluate(value=>{
      window.cliUnverified=value
      return window.pathProbe.calls.length
    },failed)
    await page.getByRole('button',{name:lang==='zh'?'重新诊断':'Run again',exact:true}).press('Enter')
    await page.locator('[data-agent-recheck]:enabled').waitFor({state:'attached'})
    assert.equal(await page.evaluate(()=>window.pathProbe.calls.length),prior,'Doctor must not request path access')
  }
  const cliState=setup.locator('[data-agent-cli]')
  const failedLabel=lang==='zh'?'未找到或核验失败':'Missing or verification failed'
  return {page,lang,ids,setup,pathButton,asCli,asMcp,mode,panel,folder,checkHidden,initial,inspect,recheck,cliState,failedLabel}
}
export async function exercisePaths(page,lang,ids){
  await mockPaths(page)
  const agent=page.locator('[data-connect-agent]')
  const initial=await page.locator('[data-project-page][aria-pressed="true"]').getAttribute('data-project-page')
  await agent.press('Enter')
  await page.locator('[data-agent-page]').selectOption(initial)
  const controls=pathControls(page,lang,ids,initial)
  const {setup,mode,pathButton}=controls
  await setup.getByRole('radio',{name:'Codex',exact:true}).check()
  await checkPrograms(controls)
  await rejectInvalidPaths(controls)
  await mode('cli-only')
  await pathButton.press('Enter')
  await setup.locator('[data-show-cli]').press('Enter')
  await setup.locator('[data-project-cli]').waitFor()
  const probeText=await setup.locator('[data-agent-probe]').innerText()
  controls.probeText=probeText
  await revokeCli(controls)
  await isolateMcp(controls)
  await changeScope(controls)
}

async function checkPrograms({page,lang,setup,pathButton,asCli,asMcp,checkHidden,initial,inspect}){
  const valid=await inspect('cli-only')
  const first=await setup.locator('[data-handoff="first"] code').textContent()
  assert.match(first,/PowerShell.*context.*--page /)
  await singleHandoff(page,'first',first,lang)
  await singleHandoff(page,'binding',`& '${paths.cli}' binding status --workspace-dir '${paths.root}' --page ${initial} --json`,lang)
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
}

async function rejectInvalidPaths({setup,pathButton,asCli,asMcp,mode,checkHidden}){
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
}

async function revokeCli({page,lang,setup,pathButton,mode,panel,folder,checkHidden,recheck,cliState,failedLabel,probeText}){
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
}

async function isolateMcp({page,lang,setup,pathButton,asCli,asMcp,mode,checkHidden,recheck,cliState,probeText}){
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
}

async function changeScope({page,ids,setup,pathButton,mode,panel,checkHidden,initial}){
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
