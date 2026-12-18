import assert from 'node:assert/strict'
import {join} from 'node:path'
import {evidenceDir} from '../../../../tests/phase4/binding-batch.browser.mjs'
import {openWorkspace,refreshLocal,singleHandoff} from './handoff.mjs'
export async function exerciseWorkspace(controls){
  await retryPicker(controls)
  await rejectWorkspace(controls)
  await approveWorkspace(controls)
  await checkRequest(controls)
  await rejectReadback(controls)
  await resetWorkspace(controls)
}

async function retryPicker({page,lang,panel,mode,writes,skill,dsh,choose,request,parent}){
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
}

async function rejectWorkspace({confirm,status,review,mode,writes,pending,choose,request,shortcut,parent,same}){
  await mode('same')
  await choose.press('Enter')
  await pending.waitFor()
  assert.equal(await same.count(),1)
  assert.equal(await request.count(),0)
  for(const [m,re] of [['cancel-picker',/取消|Cancelled/],['outside',/四级|four levels/]]){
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
}

async function approveWorkspace({page,lang,panel,confirm,status,review,mode,writes,skill,pending,dsh,choose,request,catalog,parent}){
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
}

async function checkRequest({folder,page,lang,agent,panel,status,skill,dsh,request,shortcut,catalog,parent}){
  assert.equal(await page.locator('[data-agent-page]').inputValue(),'all')
  const phrase=lang==='zh'?'/ui-manager 只读检查整个项目，运行 check --all --json，报告阻断项和警告。':'/ui-manager Check the whole project with check --all --json and report blockers and warnings without edits.'
  assert.equal(await panel.locator('[data-handoff="binding"]').count(),0)
  await singleHandoff(page,'dsh',phrase,lang)
  assert.equal(await catalog.count(),1)
  await shortcut.getByRole('button').press('Enter')
  await shortcut.getByRole('status').filter({hasText:/已复制|Copied/}).waitFor()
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
}

async function rejectReadback({page,agent,panel,confirm,status,mode,writes,dsh,request,shortcut}){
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
}

async function resetWorkspace({page,lang,agent,panel,confirm,status,review,mode,writes,skill,dsh,choose,request,parent,folder}){
  // Only the chosen client survives temporarily. A reopened panel has no prior review or authority.
  const results={}
  for(const action of ['collapse','method','library']){
    await dsh.check()
    await mode('exact')
    await choose.press('Enter')
    await parent.waitFor()
    await request.waitFor()
    const count=await page.evaluate(()=>window.skillFixture.calls.length)
    await leave(page,action,panel,agent)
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

async function leave(page,action,panel,agent){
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
}
