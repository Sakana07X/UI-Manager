import assert from 'node:assert/strict'
import {evidenceDir} from '../../../../tests/phase4/binding-batch.browser.mjs'
import {refreshLocal} from './handoff.mjs'
import {exerciseWorkspace} from './workspace.mjs'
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
function mockSkill(){
  window.localSkills={codex:'new',dshApp:'new'}
  const original=window.__TAURI__.core.invoke
  const mock=window.skillFixture={calls:[],mode:'new',clipboard:null}
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{mock.clipboard=text}}})
  function select(args){
    if(args.workspace==='choose'){
      if(mock.mode==='cancel-picker')throw Error('operation cancelled')
      if(mock.mode==='outside')throw Error('INVALID_DSH_WORKSPACE')
      mock.parent=mock.mode!=='same'
      return
    }
    if(args.workspace==='app')mock.parent=false
    if(!['app','selected'].includes(args.workspace))throw Error('Missing workspace')
  }
  window.__TAURI__.core.invoke=invoke
  async function invoke(name,args={}){
    if(!['project_skill_preview','project_skill_install'].includes(name))return original(name,args)
    mock.calls.push([name,args])
    if(args.projectId!=='isolated-project')throw Error('Unexpected project')
    const {client}=args
    if(client==='dsh' && name==='project_skill_preview')select(args)
    const parent=client==='dsh' && mock.parent
    const revision=(parent?'b':'a').repeat(64)
    if(name==='project_skill_install'){
      if(!['codex','dsh'].includes(client)||args.revision!==revision||args.workspace)throw Error('Wrong approval')
      if(mock.mode==='cancel')throw Error('operation cancelled')
      if(mock.mode==='stale')throw Error('STALE_REVISION')
      if(mock.mode==='unsafe')throw Error('CONFLICT')
      mock.mode='exact'
    }
    return window.skillReport(client,parent,revision,args)
  }
}

function reports(){
  window.skillReport=(client,parent,revision,args)=>{
    const mock=window.skillFixture
    const state=client==='manual'?'manual':['exact','conflict'].includes(mock.mode)?mock.mode:'new'
    const base=client==='manual'?'ui-manager/':client==='dsh'&&mock.mode!=='wrong-client'?'.dsh/skills/ui-manager/':'.agents/skills/ui-manager/'
    const files=['SKILL.md','references/browser-verification.md'].map((file,i)=>({
      path:base+file,content:'Bundled file '+i,state,sha256:String(i).repeat(64),
    }))
    if(mock.mode==='invalid')files[0].path='unrelated.md'
    if(client==='manual'||mock.mode==='absent')return {client,state,revision,files}
    const scope=parent?{kind:'parent',appName:'repo',workspaceName:'workspace',appRelative:'./repo',gitRoot:'unknown',appGit:true}
      :{kind:'app',appName:'repo',workspaceName:'repo',appRelative:'.',gitRoot:'app',appGit:true}
    if(parent)files[0].content='Use managed application ./repo'
    if(mock.mode==='wrong-root')scope.appRelative='../different'
    if(mock.mode==='mislabeled')scope.workspaceName='unrelated'
    if(mock.mode==='wrong-readback'&&args.workspace==='selected')scope.workspaceName='other'
    return {client,state,revision,files,scope}
  }
}
export async function exerciseSkill(page,lang) {
  const agent=page.locator('[data-connect-agent]')
  const panel=page.locator('#agent-setup')
  const open=panel.locator('[data-install-skill]')
  const confirm=panel.locator('[data-skill-confirm]')
  const status=panel.locator('[data-skill-state]')
  const review=s=>panel.locator('[data-skill-plan][data-state="'+s+'"]')
  const mode=m=>page.evaluate(value=>{window.skillFixture.mode=value},m)
  const writes=()=>page.evaluate(()=>window.skillFixture.calls.filter(([name])=>name==='project_skill_install'))
  const skill=panel.locator('[data-agent-skill]')
  const pending=review('new')
  const dsh=panel.getByRole('radio',{name:/DeepSeek Harness/})
  const choose=panel.locator('[data-dsh-choose]')
  const request=panel.locator('[data-dsh-request]')
  const shortcut=panel.locator('[data-handoff="dsh"]')
  const catalog=panel.locator('[data-dsh-catalog="unverified"]')
  const parent=panel.locator('[data-dsh-scope="parent"]')
  const same=panel.locator('[data-dsh-scope="app"]')
  const folder=evidenceDir()
  const controls={page,lang,agent,panel,open,confirm,status,review,mode,writes,skill,pending,dsh,choose,request,shortcut,catalog,parent,same,folder}
  await page.evaluate(reports)
  await page.evaluate(mockSkill)
  await previewFiles(controls)
  await verifyInstall(controls)
  await checkWorkspace(controls)
  await checkApp(controls)
  await exerciseWorkspace(controls)
}

async function previewFiles({skill,pending,page,lang,agent,panel,open,confirm,review}){
  await refreshLocal(page,lang)
  await agent.press('Enter')
  await open.waitFor()
  await panel.getByRole('radio',{name:'Codex',exact:true}).check()
  assert.match(await open.textContent(),/预览安装文件|Preview installation files/)
  assert.equal(await page.evaluate(()=>window.skillFixture.calls.length),0)
  await open.press('Enter')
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
}

async function verifyInstall({page,lang,agent,panel,open,confirm,status,review,mode,writes,skill}){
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
  assert.deepEqual(await page.evaluate(()=>window.skillFixture.calls.at(-1)),['project_skill_preview',{projectId:'isolated-project',client:'codex',workspace:'selected'}])
  await refreshSkill(page,lang,panel)
  await open.press('Enter')
  await review('exact').waitFor()
  assert.match(await status.innerText(),/无需重复安装|No installation needed/)
  assert.equal(await confirm.count(),0)
  assert.equal((await writes()).length,4)
}

async function checkWorkspace({panel,open,confirm,status,review,mode,skill,dsh}){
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
  assert.match(await choose.innerText(),/选择工作区|Choose workspace/)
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
}

async function checkApp({page,lang,panel,open,confirm,status,review,mode,writes,skill,pending,dsh,request,catalog,same,folder}){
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
}
