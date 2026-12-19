// A disposable CLI-backed project; the browser simulates the native transport only.
// The analysis, generated proposal, preview and revision checks all use the real binary.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,lstatSync,readFileSync,realpathSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {preview} from 'vite'
import {root,rendererBuild,fixture,attachProject} from './workbench.fixture.mjs'

let cleanup,server,browser
const isolated=fixture({after(fn){cleanup=fn}})
const {workspace,home,digest}=isolated
const motion=process.env.UI_MANAGER_TEST_MOTION==='expressive'
if(motion){
  // Scoped to this disposable test copy; the source application keeps subtle motion.
  const path=join(workspace,'.ui-manager.json')
  const brief=JSON.parse(readFileSync(path,'utf8'))
  assert.equal(brief.motionLevel,'subtle')
  brief.motionLevel='expressive'
  writeFileSync(path,JSON.stringify(brief,null,2)+'\n')
}
const before=digest()
const catalog=JSON.parse(readFileSync(join(root,'packages/design-knowledge/extended.json'),'utf8'))
const scenario=catalog.entries.find(entry=>entry.id==='uupm-scenario-7')
const binary=join(root,'target',...(process.env.UI_MANAGER_RENDERER_ROUND==='library'?['polish','library']:['debug']),process.platform==='win32'?'ui-manager.exe':'ui-manager')
const executablePath=[process.env.UI_MANAGER_BROWSER,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe')].find(path=>path&&existsSync(path))
const errors=[],answers=[]
try{
  server=await preview({configFile:false,build:{outDir:rendererBuild.outDir??join(root,'apps/desktop/dist')},
    preview:{host:'127.0.0.1',port:0,open:false,cors:false}})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  browser=await chromium.launch({executablePath,headless:true})
  const page=await browser.newPage({viewport:{width:1280,height:800},colorScheme:'light',reducedMotion:'reduce'})
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
  const {events}=await attachProject(page,isolated)
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}}))
  await page.exposeBinding('designProposal',({frame},command,{projectId,op,payload})=>{
    assert.equal(frame,page.mainFrame())
    assert.equal(projectId,'project-session')
    const {pageId,base,brief,scenario,layoutId,priority,lang}=payload
    const fresh=command==='studio'
    assert.equal(op,fresh?'studio propose':'context')
    const args=fresh?['studio','propose','--stdin']:['context','--page',pageId,'--base',base,'--brief',brief,'--lang',lang,
      ...(scenario?['--scenario',scenario]:[]),...(layoutId?['--layout',layoutId]:[]),...(priority?['--priority',priority]:[])]
    const proc=spawnSync(binary,[...args,'--workspace-dir',workspace,'--json'],{
      env:{...process.env,UI_MANAGER_HOME:home},windowsHide:true,input:fresh?JSON.stringify(payload):'',encoding:'utf8',timeout:25000,
    })
    if(proc.status!==0)errors.push(proc.stderr)
    assert.equal(proc.status,0,proc.stderr)
    const data=JSON.parse(proc.stdout)
    answers.push(data)
    return data
  })
  await page.addInitScript(()=>{
    const forward=window.__TAURI__.core.invoke
    window.__TAURI__.core.invoke=(cmd,args)=>
      args?.op==='studio propose'||(args?.op==='context'&&args.payload?.brief)
        ?window.designProposal(cmd,args):forward(cmd,args)
  })
  const el=key=>page.locator('[data-design-'+key+']')
  const button=name=>page.getByRole('button',{name,exact:true})
  const shot=async name=>{
    if(process.env.UI_MANAGER_RENDERER_ROUND==='library')
      await page.screenshot({path:join(root,'target/polish/library/'+name+'.png')})
  }
  const overflow=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
  await page.goto(origin+'/#/connect')
  const brief=motion?'数据分析看板 hover':'数据分析看板'
  await page.locator('#project-page textarea').fill(brief)
  await page.goto(origin+'/#/library')
  await page.locator('[data-library-panel=design]').click()
  await el('search').fill(scenario.id)
  await el('in-studio').click()
  await el('brief').waitFor()
  assert.equal(await el('brief').inputValue(),brief)
  assert.equal(await el('scenario').inputValue(),scenario.id)
  // Only the explicitly chosen source scenario travels between the two
  // planning modes. The current page's prompt and priority stay page-specific.
  await el('priority').selectOption('clients')
  await el('new').press('Enter')
  const carried=await el('scenario').inputValue()
  assert.equal(await el('brief').inputValue(),'')
  assert.equal(await el('priority').count(),0)
  await el('current').press('Enter')
  const backInPage=await el('scenario').inputValue()
  assert.equal(await el('brief').inputValue(),brief)
  assert.equal(await el('priority').inputValue(),'')
  await el('scenario').selectOption('uupm-scenario-30')
  await el('new').click()
  const changed=await el('scenario').inputValue()
  await el('scenario').selectOption('')
  await el('current').click()
  const cleared=await el('scenario').inputValue()
  assert.deepEqual({carried,backInPage,changed,cleared},
    {carried:scenario.id,backInPage:scenario.id,changed:'uupm-scenario-30',cleared:''})
  assert.equal(answers.length,0)
  assert.deepEqual(digest(),before)
  await el('scenario').selectOption(scenario.id)
  await el('priority').selectOption('clients')
  await el('request').click()
  await el('adopt').waitFor()
  assert.equal(answers[0].status,'ready')
  assert.equal(answers[0].scenarioId,scenario.id)
  assert.ok((await el('proposal').innerText()).includes(scenario.design.pattern.zh))
  await page.locator('[data-design-evidence] summary').click()
  await el('proposal').evaluate(el=>el.scrollIntoView({block:'start'}))
  await page.locator('[data-evidence="'+scenario.id+'"]').waitFor()
  assert.ok((await el('evidence').innerText()).includes(scenario.url))
  await overflow()
  await shot('existing')
  await page.setViewportSize({width:375,height:667})
  await overflow()
  await shot('existing-375')
  const supplements=answers[0].complements
  assert.ok(supplements.some(item=>item.id==='meta-astryx-dashboard'))
  assert.equal(supplements.some(item=>item.kind==='motion'),motion)
  assert.equal(await el('supplement').count(),supplements.length)
  assert.equal(await page.locator('[data-attach-reference]:checked').count(),0)
  assert.equal(await el('motion').count(),motion?1:0)
  const info=supplements.find(item=>item.id===(motion?'uupm-motion-2':'meta-astryx-dashboard'))
  const key=scenario.id+':'+info.id
  const block=page.locator('[data-design-supplement="'+key+'"]')
  await block.locator('summary').click()
  assert.equal(await block.locator('code').last().innerText(),info.url)
  if(motion){
    assert.deepEqual(await block.locator('dd').allTextContents(),[info.timing.trigger, info.timing.duration,info.timing.easing])
    assert.match(await el('proposal').innerText(),/系统已启用减少动态效果/)
  }else{
    assert.deepEqual(await block.locator('ol[data-grid] li b').allTextContents(),info.sections)
  }
  const toggle=block.getByRole('checkbox')
  const handoff=page.locator('[data-comparison] pre')
  const citations=page.locator('[data-include-sources]')
  const openComparison=()=>page.locator('[data-comparison] summary').click()
  async function copyPreview(){
    const expected=await handoff.textContent()
    assert.ok(expected&&!expected.includes('secret-example-517')&&!expected.includes(workspace)&&!expected.includes(home))
    await page.locator('[data-copy-comparison]').click()
    assert.equal(await page.evaluate(()=>window.copied),expected)
    return expected
  }
  assert.ok(!(await handoff.textContent()).includes(info.id))
  await toggle.focus()
  await page.keyboard.press('Space')
  await openComparison()
  assert.equal(await citations.isChecked(),false)
  const withExtra=await copyPreview()
  assert.ok(withExtra.includes(info.id)&&withExtra.includes(info.recommendation))
  assert.doesNotMatch(withExtra,/https?:|sourceKey/)
  await citations.focus()
  await page.keyboard.press('Space')
  assert.equal(await page.locator('[data-comparison] [role=status]').count(),0)
  assert.ok((await copyPreview()).includes(info.url))
  await openComparison()
  await toggle.uncheck()
  assert.ok(!(await handoff.textContent()).includes(info.url))
  assert.equal(await page.locator('[data-comparison] [role=status]').count(),0)
  await block.evaluate(element=>element.scrollIntoView({block:'start'}))
  await shot(motion?'motion-reference-375':'structure-reference-375')
  await overflow()
  assert.deepEqual(digest(),before)
  await toggle.check()
  await el('adopt').click()
  const trail=page.locator('[data-draft-evidence]')
  await trail.locator(':scope > summary').click()
  const chosenText=await trail.locator('pre').textContent()
  assert.ok(chosenText.includes(scenario.id)&&chosenText.includes(info.id)&&chosenText.includes(info.recommendation))
  assert.ok(!chosenText.includes(workspace)&&!chosenText.includes(home)&&!chosenText.includes('secret-example-517'))
  assert.ok(supplements.every(item=>item.id===info.id || !chosenText.includes(item.id)))
  await trail.locator('[data-copy-draft-evidence]').click()
  assert.equal(await page.evaluate(()=>window.copied),chosenText)
  await overflow()
  await button('审阅差异').click()
  const dialog=page.locator('.studio-dialog[open]')
  await dialog.waitFor()
  assert.ok((await dialog.innerText()).includes('clients'))
  assert.ok((await dialog.locator('[data-review-evidence]').innerText()).includes(info.id))
  await shot('preview-375')
  await page.keyboard.press('Escape')
  await button('放弃草稿修改').click()
  assert.equal(await trail.count(),0)
  assert.deepEqual(digest(),before)
  await el('scenario').selectOption('')
  await el('priority').selectOption('')
  await el('brief').fill('qxv-wz-000')
  await el('request').click()
  await el('proposal').waitFor()
  assert.equal(answers.at(-1).status,'needs-input')
  assert.equal(await el('adopt').count(),0)
  await el('brief').fill('数据分析看板与知识库 secret-example-517')
  assert.equal(await el('proposal').count(),0)
  await el('request').click()
  await el('option').first().waitFor()
  assert.equal(await el('option').count(),2)
  assert.equal(await page.locator('[data-attach-reference]:checked').count(),0)
  assert.equal(await el('adopt').count(),0)
  await overflow()
  await page.setViewportSize({width:1280,height:800})
  await el('proposal').evaluate(el=>el.scrollIntoView({block:'start'}))
  assert.equal(await page.locator('.proposal-choices').evaluate(el=>el.scrollHeight>el.clientHeight+1),false)
  await shot('comparison')
  const changeLanguage=async label=>{
    await page.locator('.settings-open').click()
    await page.getByText(label,{exact:true}).click()
    await page.locator('#primary-rail a[href$="/studio"]').click()
    await page.locator('[data-page=studio]').waitFor()
    assert.equal(await el('proposal').count(),0)
  }
  async function verifySummary(lang){
    const choices=answers.at(-1).candidates
    assert.equal(choices.length,2)
    await openComparison()
    assert.equal(await citations.isChecked(),false)
    const compact=await copyPreview()
    assert.ok(compact.includes(lang==='en'?'Compare fit':'请比较'))
    assert.doesNotMatch(compact,/https?:|\.csv|\.md|[A-Za-z]:\\/)
    const evidence=new Map(choices.flatMap(row=>row.upstreamEvidence.map(item=>[item.id,item])))
    const ids=compact.match(/[a-z]+(?:-[a-z0-9]+)+/g)??[]
    for(const id of evidence.keys())assert.equal(ids.filter(v=>v===id).length,1,id)
    for(const choice of choices){
      assert.ok(compact.includes(choice.layout)&&compact.includes(choice.tradeoffs[0]))
      for(const item of [...choice.missing,...choice.conflicts]){
        if(item.includes('此配对达到普通文字 4.5:1')||item.includes('This pair meets 4.5:1')){
          assert.ok(!compact.includes(item))
          assert.ok(compact.includes(lang==='zh'?'复核文字对比度':'Recheck text contrast'))
        }else assert.ok(compact.includes(item))
      }
    }
    await citations.check()
    assert.equal(await page.locator('[data-comparison] [role=status]').count(),0)
    const full=await copyPreview()
    assert.ok(full.startsWith(compact)&&compact.length<full.length/2)
    for(const item of evidence.values()){
      assert.equal(full.split(item.url).length,2)
      if(item.palette)assert.ok(full.includes(item.palette.url))
    }
    await citations.uncheck()
    assert.equal(await copyPreview(),compact)
    await citations.check()
    assert.deepEqual(digest(),before)
    if(process.env.UI_MANAGER_RENDERER_ROUND==='library') {
      const path=join(root,'target/polish/library/comparison-'+lang+'.json')
      writeFileSync(path,JSON.stringify({compact,full}))
    }
    await overflow()
  }
  await verifySummary('zh')
  await changeLanguage('English')
  await el('brief').fill('Analytics Dashboard and Knowledge Base secret-example-517')
  await el('request').click()
  await el('option').first().waitFor()
  await verifySummary('en')
  await page.locator('[data-design-choose="uupm-scenario-30"]').click()
  await el('evidence').waitFor()
  assert.equal(await citations.isChecked(),false)
  assert.equal(answers.at(-1).scenarioId,'uupm-scenario-30')
  assert.equal(await el('adopt').count(),0)
  assert.match(await page.locator('[data-layout-note]').innerText(),/Reference only/)
  assert.equal(await page.locator('[data-layout-picker]').count(),0)
  await changeLanguage('中文')
  assert.deepEqual(digest(),before)
  await el('new').click()
  // Inspecting an automatically matched candidate isn't an explicit source filter.
  assert.equal(await el('scenario').inputValue(),'')
  await el('title').fill('分析趋势')
  await el('id').fill('connect')
  await el('brief').fill('数据分析看板')
  assert.ok(await el('request').isDisabled())
  await el('id').fill('trend-summary')
  await el('request').click()
  await el('option').first().waitFor()
  assert.equal(await el('option').count(),1)
  assert.equal(await el('adopt').count(),0)
  await el('choose').click()
  await el('adopt').waitFor()
  const fresh=answers.at(-1)
  assert.equal(fresh.status,'ready')
  assert.equal(fresh.page.id,'trend-summary')
  assert.equal(fresh.requiresBinding,true)
  await page.setViewportSize({width:1280,height:800})
  await overflow()
  await shot('new-page')
  const adapted=page.locator('[data-layout-source]')
  const standard=page.locator('[data-layout-base]')
  const originLayout=catalog.entries.find(entry=>entry.id==='meta-astryx-dashboard')
  assert.equal(fresh.layoutOption.id,originLayout.id)
  assert.ok(await standard.isChecked())
  assert.deepEqual(await page.locator('[data-layout-original]>span>span').allTextContents(),['密集数据总览','向下钻取'])
  assert.equal(fresh.layoutOption.requiresChoice,true)
  assert.match(fresh.layoutOption.adaptation,/不支持跨行/)
  // Optional evidence comes only from the disposable CLI fixture. Constrain
  // output to the existing approved QA folder, never a path from the project.
  async function comparisonShot(width){
    const selected=process.env.UI_MANAGER_BINDING_EVIDENCE
    const folder=join(root,'target','quality','binding-r3')
    if(!selected || resolve(selected)!==folder)return
    assert.equal(realpathSync(folder),join(realpathSync(root),'target','quality','binding-r3'))
    const path=join(folder,'proposal-'+width+'.png')
    const prior=lstatSync(path,{throwIfNoEntry:false})
    assert.ok(!prior || (prior.isFile()&&prior.nlink===1))
    const panel=page.locator('[data-layout-picker]')
    const size=page.viewportSize()
    await page.setViewportSize({width,height:1050})
    await panel.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    await panel.screenshot({path,animations:'disabled'})
    await page.setViewportSize(size)
  }
  const widths=value=>page.locator('[data-layout-width="'+value+'"]')
  const checkLines=async(width,columns)=>{
    await page.waitForFunction(w=>document.querySelector('[data-layout-width="'+w+'"]')?.checked,width)
    assert.deepEqual(await page.locator('[data-layout-adapted]>span').evaluateAll(lines=>
      lines.map(line=>line.children.length)),columns)
    const cells=await page.locator('[data-layout-adapted]>span>span').evaluateAll(items=>
      items.map(item=>({x:item.getBoundingClientRect().left,y:item.getBoundingClientRect().top})))
    assert.equal(new Set(cells.map(cell=>cell.y)).size,columns.length)
    assert.equal(new Set(cells.map(cell=>cell.x)).size,Math.max(...columns))
    await overflow()
  }
  await checkLines(1280,[1,2,2,1])
  await comparisonShot(1280)
  await page.setViewportSize({width:375,height:667})
  await checkLines(375,[1,1,1,1,1,1])
  assert.ok(await standard.isChecked())
  await comparisonShot(375)
  await page.setViewportSize({width:1280,height:800})
  await checkLines(1280,[1,2,2,1])
  const diagram=page.locator('[data-layout-adapted]>span>span')
  assert.deepEqual(await diagram.allTextContents(),originLayout.sections.map(item=>item.zh))
  assert.deepEqual(await diagram.evaluateAll(items=>items.map(x=>x.title)),originLayout.geometry.map(item=>item.key))
  await adapted.focus()
  await page.keyboard.press('Space')
  assert.ok(await adapted.isChecked())
  assert.match(await el('proposal').innerText(),/revenue 6\/12/)
  assert.match(await el('proposal').innerText(),/revenue 12\/12/)
  await openComparison()
  const alternateComparison=await copyPreview()
  assert.ok(alternateComparison.includes(originLayout.id)&&alternateComparison.includes('不支持跨行'))
  assert.ok(!alternateComparison.includes('trend-summary'))
  const requestCount=answers.length
  await widths(1280).focus()
  await page.keyboard.press('ArrowRight')
  await checkLines(768,[1,2,2,1])
  assert.match(await page.locator('[data-layout-status]').innerText(),/768 px.*4 行.*6 个槽位/)
  await page.keyboard.press('ArrowRight')
  await checkLines(375,[1,1,1,1,1,1])
  assert.match(await page.locator('[data-layout-status]').innerText(),/375 px.*6 行.*6 个槽位/)
  assert.ok(await widths(375).evaluate(el=>el===document.activeElement))
  assert.ok(await adapted.isChecked())
  assert.equal(await handoff.textContent(),alternateComparison)
  assert.equal(await page.evaluate(()=>window.copied),alternateComparison)
  assert.equal(answers.length,requestCount)
  assert.deepEqual(digest(),before)
  await standard.check()
  assert.match(await page.locator('[data-layout-status]').innerText(),/375 px.*2 行.*2 个槽位/)
  assert.ok(!(await copyPreview()).includes(originLayout.id))
  await openComparison()
  await page.setViewportSize({width:375,height:667})
  await adapted.check()
  await overflow()
  assert.deepEqual(digest(),before)
  await el('adopt').click()
  await page.setViewportSize({width:1280,height:800})
  await button('审阅差异').click()
  await dialog.waitFor()
  assert.ok((await dialog.innerText()).includes(fresh.view))
  const variantChanges=await dialog.locator('li details pre').allTextContents()
  assert.ok(variantChanges.some(raw=>raw.includes('"traffic"') && raw.includes('"6+6"') && raw.includes('"active-users"')))
  assert.ok(variantChanges.every(raw=>!raw.includes('"data-dense"') && !raw.includes(originLayout.id)))
  assert.ok((await dialog.locator('[data-review-evidence]').innerText()).includes(originLayout.id))
  await page.keyboard.press('Escape')
  assert.deepEqual(digest(),before)
  assert.ok(!events.some(([_,op])=>op==='studio apply'||op==='studio save'))
  await button('保存草稿').click()
  await button('载入本地草稿').waitFor()
  await page.reload()
  await button('载入本地草稿').click()
  await page.locator('[data-inspector=proposal]').click()
  await trail.locator(':scope > summary').click()
  const restored=await trail.locator('pre').textContent()
  assert.ok(restored.includes(scenario.id)&&restored.includes(originLayout.id))
  assert.ok(!motion||!restored.includes(info.id))
  assert.ok((await trail.locator('[data-draft-layout]').innerText()).includes(originLayout.title.zh))
  assert.match(restored,/没有跨行或上游组件/)
  assert.ok(!restored.includes('trend-summary')&&!restored.includes(fresh.view))
  await button('放弃草稿修改').click()
  assert.equal(await trail.count(),0)
  assert.deepEqual(digest(),before)
  assert.equal(events.filter(([_,op])=>op==='studio save').length,1)
  assert.ok(!events.some(([_,op])=>op==='studio apply'))
  // No published project component is installed in this fixture. Creating
  // real named slots must still validate, without retired placeholder IDs.
  await page.locator('[data-inspector=block]').click()
  assert.equal(await page.locator('[data-add-component],[data-add-slot],[data-add-overlay]').count(),0)
  await button('载入本地草稿').click()
  assert.ok(await page.locator('[data-add-component]').isDisabled())
  await page.locator('[data-add-slot]').click()
  await page.locator('[data-add-overlay]').click()
  await button('审阅差异').click()
  await dialog.waitFor()
  const changes=await dialog.locator('li details pre').allTextContents()
  assert.ok(changes.some(raw=>raw.includes('"slot"')&&raw.includes('"overlay"')))
  assert.ok(changes.every(raw=>!raw.includes('ui-card')&&!raw.includes('ui-dialog')))
  await page.keyboard.press('Escape')
  // Loading an older local copy must not silently erase the new slot and overlay.
  {
    const load=button('载入本地草稿')
    const pending=page.locator('dialog[open][data-replace-draft]')
    const slot=page.locator('[data-move="slot"]')
    const overlay=page.locator('[data-canvas-block=overlay]')
    const editing=async()=>({slot:await slot.count(),overlay:await overlay.count()})
    const preserved={slot:1,overlay:1}
    const actions=events.length
    const record=async label=>{
      const directory=process.env.UI_MANAGER_BINDING_EVIDENCE
      const candidate=['binding-r29','binding-r29-before'].find(name=>directory&&resolve(directory)===join(root,'target','quality',name))
      if(!candidate)return
      const folder=join(root,'target','quality',candidate)
      assert.equal(realpathSync(folder),join(realpathSync(root),'target','quality',candidate))
      const path=join(folder,'draft-'+label+'.png')
      const prior=lstatSync(path,{throwIfNoEntry:false})
      assert.ok(!prior||(prior.isFile()&&prior.nlink===1))
      await page.screenshot({path,animations:'disabled'})
    }
    assert.deepEqual(await editing(),preserved)
    await load.press('Enter')
    const result={...await editing(),confirmation:await pending.count()}
    await record('load')
    assert.deepEqual(result,{...preserved,confirmation:1},'Loading a local draft discarded later edits: '+JSON.stringify(result))
    assert.ok(await pending.evaluate(el=>el.matches(':modal')&&document.activeElement?.textContent.trim()==='继续编辑'))
    await page.keyboard.press('Escape')
    await pending.waitFor({state:'hidden'})
    assert.ok(await load.evaluate(el=>el===document.activeElement))
    assert.deepEqual(await editing(),preserved)
    await page.setViewportSize({width:375,height:667})
    await load.press('Enter')
    await record('narrow')
    assert.ok(await pending.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight))
    await pending.getByRole('button',{name:'继续编辑',exact:true}).press('Enter')
    await pending.waitFor({state:'hidden'})
    assert.ok(await load.evaluate(el=>el===document.activeElement))
    assert.deepEqual(await editing(),preserved)
    await load.press('Enter')
    await pending.getByRole('button',{name:'载入并替换',exact:true}).press('Enter')
    await pending.waitFor({state:'hidden'})
    assert.deepEqual(await editing(),{slot:0,overlay:0})
    assert.equal(await trail.locator('pre').textContent(),restored)
    await page.setViewportSize({width:1280,height:800})
    assert.equal(events.length,actions)
    assert.deepEqual(digest(),before)
  }
  await button('放弃草稿修改').click()
  assert.deepEqual(digest(),before)
  // Follow an exact catalog structure to a scenario with several layouts.
  // The generic brief intentionally contains none of the layout-specific tags.
  {
    const layout='uupm-layout-31', shop='uupm-scenario-3'
    const source=catalog.entries.find(ref=>ref.id===layout)
    assert.ok(source.appliesTo.includes(shop))
    await page.goto(origin+'/#/library')
    await page.locator('[data-library-panel=design]').click()
    await el('search').fill(layout)
    await page.locator('[data-design-entry="'+layout+'"]').click()
    await page.locator('[data-design-related="'+shop+'"]').click()
    assert.ok((await el('in-studio').innerText()).includes(source.title.zh))
    await el('in-studio').click()
    await page.waitForFunction(id=>document.querySelector('[data-design-scenario]')?.value===id,shop)
    assert.equal(await el('layout').inputValue(),layout)
    assert.ok(await el('priority').isDisabled())
    assert.deepEqual(await el('layout').locator('option').evaluateAll(options=>options.map(o=>o.value)),
      ['', 'uupm-layout-19','uupm-layout-29',layout])
    // Existing slots differ. Preserve the chosen reference without allowing a rewrite.
    await el('brief').fill('电子商务')
    await el('request').click()
    await page.locator('[data-layout-note]').waitFor()
    assert.ok(answers.at(-1).complements.some(item=>item.id===layout))
    assert.equal(await el('adopt').count(),0)
    await el('new').click()
    assert.equal(await el('layout').inputValue(),layout)
    await el('title').fill('产品目录')
    await el('id').fill('shop-products')
    await el('brief').fill('电子商务')
    await el('request').click()
    await el('adopt').waitFor()
    const choice=answers.at(-1)
    assert.equal(choice.scenarioId,shop)
    assert.equal(choice.layoutOption?.id,layout,'Do not silently substitute a different structure from the same scene')
    assert.ok(choice.complements.some(ref=>ref.kind==='layout' && ref.id===layout))
    assert.ok(await standard.isChecked())
    assert.ok(!(await handoff.textContent()).includes(layout))
    await page.setViewportSize({width:375,height:667})
    await adapted.check()
    await overflow()
    assert.ok((await handoff.textContent()).includes(layout))
    assert.deepEqual(await page.locator('[data-layout-adapted]>span>span').allTextContents(),source.sections.map(part=>part.zh))
    await el('adopt').click()
    await page.setViewportSize({width:1280,height:800})
    await button('审阅差异').click()
    await dialog.waitFor()
    assert.ok((await dialog.locator('[data-review-evidence]').innerText()).includes(layout))
    assert.ok((await dialog.locator('li details pre').allTextContents()).some(raw=>raw.includes('feature-grid-cards-4-6')))
    await page.keyboard.press('Escape')
    await button('放弃草稿修改').click()
    assert.equal(await el('scenario').inputValue(),'')
    await el('current').click()
    await el('scenario').selectOption(shop)
    assert.equal(await el('layout').inputValue(),'')
    await el('priority').selectOption('clients')
    assert.ok(await el('layout').isDisabled())
    await el('priority').selectOption('')
    await el('layout').selectOption(layout)
    await el('scenario').selectOption(scenario.id)
    assert.equal(await el('layout').inputValue(),'')
    assert.ok(await el('priority').isEnabled())
    assert.equal(await el('proposal').count(),0)
    assert.deepEqual(digest(),before)
  }
  // Following the same scenario from a different layout is a new choice,
  // unlike Escape or the explicit Back button, which restore the prior visit.
  {
    const first='uupm-layout-19', next='uupm-layout-31', shop='uupm-scenario-3'
    const start=async id=>{
      // A restored detail hides filters on the phone until Back to list.
      await el('search').waitFor({state:'attached'})
      if(!await el('search').isVisible())await el('detail').locator('.back').click()
      await el('search').fill(id)
      await page.locator('[data-design-entry="'+id+'"]').click()
    }
    const follow=id=>page.locator('[data-design-related="'+id+'"]').click()
    const checkEntry=async (id,action)=>{
      assert.equal(await el('detail').getAttribute('data-design-detail'),shop)
      const entry=el('in-studio')
      const text=await entry.innerText()
      const folder=join(root,'target','quality','binding-r25')
      const selected=process.env.UI_MANAGER_BINDING_EVIDENCE
      if(selected && resolve(selected)===folder){
        assert.equal(realpathSync(folder),join(realpathSync(root),'target','quality','binding-r25'))
        const path=join(folder,'shop-'+action+'.png')
        const prior=lstatSync(path,{throwIfNoEntry:false})
        assert.ok(!prior || (prior.isFile()&&prior.nlink===1))
        await entry.screenshot({path,animations:'disabled'})
      }
      const expected=catalog.entries.find(ref=>ref.id===id).title.zh
      assert.ok(text.includes(expected),action+': expected '+expected+'; got '+text)
    }
    await page.goto(origin+'/#/library')
    await page.locator('[data-library-panel=design]').click()
    await page.setViewportSize({width:375,height:667})
    await start(first)
    await follow(shop)
    await checkEntry(first,'initial')
    await follow(next)
    await page.keyboard.press('Escape')
    await checkEntry(first,'escape')
    await follow(next)
    await page.locator('[data-related-back]').click()
    await checkEntry(first,'back')
    await follow(next)
    await follow(shop)
    await checkEntry(next,'follow')
    await el('in-studio').click()
    await page.waitForFunction(id=>document.querySelector('[data-design-scenario]')?.value===id,shop)
    assert.equal(await el('layout').inputValue(),next)
    await el('new').click()
    await el('title').fill('产品展示')
    await el('id').fill('shop-showcase')
    await el('brief').fill('电子商务')
    await el('request').click()
    await el('adopt').waitFor()
    assert.equal(answers.at(-1).layoutOption?.id,next)
    assert.ok(await standard.isChecked())
    await overflow()
    await el('current').click()
    await page.setViewportSize({width:1280,height:800})
    await page.goto(origin+'/#/library')
    await page.locator('[data-library-panel=design]').click()
    await start(shop)
    await follow(next)
    await follow(shop)
    await checkEntry(next,'from-scene')
    await page.goto(origin+'/#/studio')
    assert.deepEqual(digest(),before)
  }
  // A visit to Studio should not destroy the path to a reference on page two.
  // Returning to the library must not itself request or approve a proposal.
  {
    const source='ui-ux-pro-max', category=source+':layout', query='uupm-layout-'
    const layout=query+'31', shop='uupm-scenario-3'
    const hit=page.locator('[data-design-entry="'+layout+'"]')
    const link=page.locator('[data-design-related="'+shop+'"]')
    const list=page.locator('.browser .results')
    const snapshot=async()=>({
      source:await el('source').inputValue(),category:await el('category').inputValue(),
      query:await el('search').inputValue(),count:await el('entry').count(),
      current:await el('detail').getAttribute('data-design-detail'),
    })
    const navigate=async()=>{
      await el('in-studio').click()
      await page.waitForFunction(id=>document.querySelector('[data-design-layout]')?.value===id,layout)
    }
    await page.goto(origin+'/#/library')
    await page.locator('[data-library-panel=design]').click()
    await el('source').selectOption(source)
    await el('category').selectOption(category)
    await el('search').fill(query)
    assert.equal(await hit.count(),0)
    await list.locator('button.more').click()
    await hit.click()
    await link.click()
    const expected=await snapshot()
    assert.equal(expected.current,shop)
    const top=await list.evaluate(node=>node.scrollTop)
    assert.ok(top>0)
    const requests=answers.length
    await navigate()
    await page.locator('#primary-rail a[href="#/library"]').click()
    await el('source').waitFor()
    assert.deepEqual(await snapshot(),expected,'Returning from Studio lost the source filters, results or related reference')
    assert.ok(Math.abs(await list.evaluate(node=>node.scrollTop)-top)<=1)
    assert.ok((await el('in-studio').innerText()).includes(catalog.entries.find(ref=>ref.id===layout).title.zh))
    await page.setViewportSize({width:375,height:667})
    await navigate()
    await page.goBack()
    await el('detail').waitFor()
    assert.deepEqual(await snapshot(),expected)
    await overflow()
    await page.locator('[data-related-back]').click()
    assert.equal(await el('detail').getAttribute('data-design-detail'),layout)
    assert.ok(await link.evaluate(node=>node===document.activeElement))
    await page.keyboard.press('Escape')
    assert.ok(await hit.evaluate(node=>node===document.activeElement))
    assert.equal(answers.length,requests)
    assert.deepEqual(digest(),before)
    await page.setViewportSize({width:1280,height:800})
    await page.goto(origin+'/#/studio')
  }
  // Local recipes are whole sets of pages. Use the real CLI and disposable
  // user registry; the project bytes must not change even on successful review.
  {
    const {run}=isolated
    const {draft,revision:base}=run('read')
    const named=structuredClone(draft)
    for(const p of named.pages){
      for(const row of Object.values(p.regions).flat())for(const block of row.blocks)delete block.component
      for(const overlay of p.overlays)delete overlay.component
    }
    const fillTo=count=>({...named,pages:[...named.pages,...Array.from({length:count-named.pages.length},(_,i)=>({
      id:'extra-'+i,title:'Additional page '+i,regions:{main:[{grid:'12',blocks:[{id:'content',span:12}]}]},overlays:[],
    }))]})
    const plusOne=fillTo(named.pages.length+1)
    const tooMany=fillTo(101-draft.pages.length)
    for(const [id,content] of [['local-alpha',named],['local-bravo',plusOne],['local-large',tooMany],['local-retired',draft]]){
      run('save',{base,kind:'recipe',id,draft:content})
    }
    // Confirm the native limits before asserting that Studio stops the same
    // additions. Existing component names may not be copied into new pages.
    const rejected=content=>run('preview',{base,draft:{...draft,pages:[
      ...draft.pages,...content.pages.map(p=>({...p,id:p.id+'-2'})),
    ]}},false)
    assert.match(rejected(tooMany),/Invalid page count/)
    assert.match(rejected(draft),/Unknown component/)
    await page.setViewportSize({width:375,height:667})
    await page.reload()
    const picker=page.getByRole('combobox',{name:'选择配方',exact:true})
    const filter=page.locator('.page-map input[type=search]:not([data-studio-filter])')
    const add=button('从配方添加页面')
    const current=page.locator('[data-current-view] bdi')
    await picker.waitFor()
    const starting=await current.innerText()
    const initial=await picker.inputValue()
    const added=[]
    async function tryBlocked(reason){
      if(await add.isEnabled()){
        await add.click()
        added.push([reason,await current.innerText()])
        if(await button('放弃草稿修改').isVisible())await button('放弃草稿修改').click()
      }
      assert.equal(await current.innerText(),starting)
    }
    await picker.selectOption('local-alpha')
    await filter.fill('bravo')
    assert.equal(await picker.inputValue(),'')
    await tryBlocked('filtered away')
    await filter.clear()
    await picker.selectOption('local-large')
    await tryBlocked('101 pages')
    assert.match(await page.locator('#recipe-hint').innerText(),/101.*100/)
    await picker.selectOption('local-retired')
    await tryBlocked('missing component')
    assert.deepEqual(added,[],'No hidden selection or invalid recipe can add pages')
    assert.match(await page.locator('#recipe-hint').innerText(),/ui-card/)
    assert.equal(initial,'')
    assert.ok(await button('审阅差异').isDisabled())
    await filter.fill('no-such-recipe')
    assert.match(await page.locator('#recipe-hint').innerText(),/没有匹配/)
    assert.ok(await add.isDisabled())
    await filter.fill('bravo')
    assert.ok(await add.isDisabled())
    await picker.focus()
    await picker.press('ArrowDown')
    assert.equal(await picker.inputValue(),'local-bravo')
    assert.ok((await page.locator('#recipe-hint').innerText()).includes(plusOne.pages.length+' 页'))
    await overflow()
    await add.press('Enter')
    assert.ok(await add.isDisabled())
    assert.equal(await current.innerText(),named.pages[0].id+'-2')
    await page.setViewportSize({width:1280,height:800})
    await button('审阅差异').click()
    await dialog.waitFor()
    assert.ok((await dialog.textContent()).includes('extra-0'))
    await page.keyboard.press('Escape')
    await button('放弃草稿修改').click()
    assert.equal(await current.innerText(),starting)
    assert.deepEqual(digest(),before)
    assert.equal(events.filter(([_,op])=>op==='studio save').length,1)
    assert.ok(!events.some(([_,op])=>op==='studio apply'))
  }
  // A stale asset lock is readable but never enters Studio, MCP or project intake.
  const legacy=await browser.newPage({viewport:{width:375,height:667},reducedMotion:'reduce'})
  legacy.setDefaultTimeout(5000)
  await legacy.addInitScript(()=>{
    localStorage.setItem('ui-manager:workbench:v1',JSON.stringify({ink:'prior-choice',lang:'en',appearance:'dark',expert:true}))
    const project={id:'legacy',name:'Retired',revision:'old',target:'vue3',gate:'L1',ready:true,
      readOnly:true,retiredAssets:['palettes/old.palette.json'],pages:[{id:'main',title:'Inbox',route:'/'},{id:'next',title:'Inbox',route:'/sent'}]}
    window.requests=[]
    window.__TAURI__={core:{invoke:async(name,args={})=>{
      if(name==='desktop_set_locale'){if(!args||(args.locale!=='zh'&&args.locale!=='en'))throw Error('Invalid locale');return null}
      window.requests.push(name)
      if(name==='desktop_status')return {appVersion:'test',project,updates:'unconfigured',activity:{events:[]}}
      if(name==='project_review'&&args.op==='review pull'&&args.payload.includeResolved===true){
        const {pageId}=args.payload
        return {items:[{pageId,reviewId:'n',message:'Legacy note '+pageId,status:'open',slot:'subject'},
          {pageId,reviewId:'r',message:'Earlier receipt',status:'resolved',slot:'subject'}]}
      }
      if(name==='intake_list'&&args.scope==='global')return {items:[],truncated:false}
      window.requests.push('unexpected')
      throw Error('Read only')
    }}}
  })
  await legacy.goto(origin+'/#/studio')
  await legacy.locator('[data-retired-assets]').waitFor()
  assert.equal(await legacy.locator('[data-proposal],[data-copy-handoff],[data-load-mcp],[data-load-cli]').count(),0)
  await legacy.locator('[data-appearance-toggle]').click()
  assert.equal(await legacy.evaluate(()=>JSON.parse(localStorage.getItem('ui-manager:workbench:v1')).ink),'prior-choice')
  await legacy.goto(origin+'/#/review')
  await legacy.locator('[data-page=review] [data-review-status=open]').filter({hasText:'Legacy note main'}).waitFor()
  assert.equal(await legacy.locator('#primary-rail a[aria-current=page]').count(),1)
  assert.equal(await legacy.locator('nav a[aria-current=page][href$="/review"]').count(),1)
  assert.deepEqual(await legacy.locator('[data-studio-pages] bdi').allInnerTexts(),['/','/sent'])
  await legacy.locator('[data-outline=subject]').click()
  assert.equal(await legacy.locator('[data-canvas-block=subject] .count').innerText(),'1')
  assert.equal(await legacy.locator('[data-review-status=resolved].target').innerText().then(t=>t.includes('Earlier receipt')),true)
  await legacy.locator('[data-studio-page-option=next]').click()
  await legacy.getByText('Legacy note next').waitFor()
  assert.equal(await legacy.locator('#note,[data-workbench-mode=edit],[data-preview-panel],[data-proposal],[data-load-mcp],[data-load-cli]').count(),0)
  assert.equal(await legacy.evaluate(()=>window.requests.includes('unexpected')),false)
  assert.ok(await legacy.evaluate(()=>!window.requests.includes('studio')))
  await legacy.goto(origin+'/#/agent')
  await legacy.locator('[data-agent-inactive]').waitFor()
  assert.equal(await legacy.locator('[data-load-cli],[data-load-mcp]').count(),0)
  await legacy.goto(origin+'/#/settings')
  await legacy.locator('[data-update-center]').waitFor()
  assert.equal(await legacy.locator('textarea').count(),0)
  await legacy.goto(origin+'/#/library')
  await legacy.locator('[data-library-panel=icons]').click()
  assert.equal(await legacy.locator('[data-import-svg],[data-insert-icon]').count(),0)
  await legacy.locator('[data-library-private]').click()
  await legacy.locator('[data-import-source]').waitFor()
  assert.equal(await legacy.evaluate(()=>window.requests.includes('unexpected')),false)
  await legacy.close()
  assert.deepEqual(errors,[])
  console.log('PASS: Studio real CLI evidence, unknown brief, existing and new drafts, both previews and cancelled writes')
} catch(error) {
  console.error(errors,answers.map(a=>[a.status,a.scenarioId,a.candidates?.length]))
  throw error
} finally {
  await browser?.close()
  await server?.close()
  cleanup()
}
