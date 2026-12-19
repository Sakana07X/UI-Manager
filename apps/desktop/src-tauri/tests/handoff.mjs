import assert from 'node:assert/strict'
import {join} from 'node:path'
import {evidenceDir} from '../../../../tests/phase4/binding-batch.browser.mjs'
export async function openWorkspace(page) {
  await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
  await page.locator('[data-connect-agent]').waitFor()
}
export async function exerciseReadiness(page){
  const panel=page.locator('#agent-setup')
  const agent=page.locator('[data-connect-agent]')
  const progress=panel.locator('[data-agent-progress]')
  const recheck=async (mcp,skills)=>{
    await page.evaluate(([mcp,skills])=>{window.localChecks={mcp};window.localSkills=skills},[mcp,skills])
    await page.getByRole('button',{name:'重新诊断'}).press('Enter')
    await page.locator('#project-checks.settled, [data-agent-recheck]:enabled').waitFor({state:'attached'})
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
export async function exerciseCliStatus(page,lang){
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
export async function singleHandoff(page,kind,expected,lang){
  const area=page.locator('[data-handoff="'+kind+'"]')
  const copy=area.getByRole('button')
  const line=area.locator('code')
  const status=area.getByRole('status')
  assert.equal(await copy.count(),1,kind+' needs one keyboard-accessible copy action')
  assert.match(await copy.innerText(),/复制|Copy/)
  assert.equal(await line.textContent(),expected)
  assert.doesNotMatch(expected,/[\r\n]/)
  const before=await clipboard(page)
  try{
    await page.locator(kind==='dsh'?'[data-skill-state]':kind==='first'?'[data-hide-paths]':'[data-show-cli]').focus()
    await page.keyboard.press('Tab')
    assert.ok(await copy.evaluate(el=>document.activeElement===el))
    await page.keyboard.press('Enter')
    await status.filter({hasText:/已复制|Copied/}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.handoffProbe.writes),[expected])
    await deniedCopy(page,copy,status,line,expected,kind,lang)
    assert.deepEqual(await page.evaluate(()=>window.handoffProbe.writes),[expected])
    assert.deepEqual(await page.evaluate(()=>[window.pathProbe?.calls.length,window.skillFixture?.calls.length,
      window.probeEvents.filter(([name])=>name!=='desktop_status').length]),before,'Copy must not trigger native requests')
  }finally{await page.evaluate(()=>{window.handoffProbe.restore();delete window.handoffProbe})}
}

export async function refreshLocal(page,lang){
  const calls=()=>page.evaluate(()=>({
    paths:window.pathProbe?.calls.length,skills:window.skillFixture?.calls.length,
    commands:window.probeEvents.map(([name])=>name).filter(name=>name!=='desktop_status')
  }))
  const before=await calls()
  await page.getByRole('button',{name:lang==='zh'?'重新诊断':'Run again',exact:true}).press('Enter')
  await page.locator('#project-checks.settled, [data-agent-recheck]:enabled').waitFor({state:'attached'})
  before.commands.push('workspace_doctor')
  assert.deepEqual(await calls(),before,'Only the explicit diagnostic request is allowed')
}

function clipboard(page){
  return page.evaluate(()=>{
    const previous=Object.getOwnPropertyDescriptor(navigator,'clipboard')
    const mock=window.handoffProbe={writes:[],restore:()=>Object.defineProperty(navigator,'clipboard',previous)}
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{
      if(mock.deny)throw Error('clipboard denied')
      mock.writes.push(text)
    }}})
    return [window.pathProbe?.calls.length,window.skillFixture?.calls.length,window.probeEvents.filter(([name])=>name!=='desktop_status').length]
  })
}

async function deniedCopy(page,copy,status,line,expected,kind,lang){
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
}
