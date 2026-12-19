import assert from 'node:assert/strict'
import {mkdirSync,realpathSync,writeFileSync} from 'node:fs'
import {isAbsolute,join,relative,resolve} from 'node:path'
import {root} from './workbench.fixture.mjs'

// Production renderer; all data and native responses in this file are synthetic.
// Optional screenshots capture only this fake inventory, never a local project.
export function evidenceDir(){
  const selected=process.env.UI_MANAGER_BINDING_EVIDENCE
  if(!selected)return
  const folder=resolve(selected)
  const target=join(root,'target')
  for(const [from,to] of [[target,folder],[realpathSync(target),realpathSync(folder)]]){
    const rel=relative(from,to)
    assert(rel&&!rel.startsWith('..')&&!isAbsolute(rel))
  }
  mkdirSync(folder,{recursive:true})
  return folder
}
function seed({doc,lang,theme,ink}) {
  localStorage.setItem('ui-manager:workbench:v1',JSON.stringify({lang,appearance:theme,ink}))
  const pages=Array.from({length:71},(_,i)=>({
    id:'team-'+i,title:'index',route:'/team-'+i,view:'app/pages/team-'+i+'/index.vue',imported:true
  }))
  const initial=['ok','bound','syntax','unsupported','layout-missing','layout-mismatch','conflict','oversize']
  const inventory=pages.map(({id,view},i)=>({pageId:id,view,reason:initial[i]??'ok'}))
  const project={id:'batch-session',name:'Field guide',target:'vue3',gate:'L1',ready:true,revision:'sample',pages,
    bindingPending:pages.map(page=>page.view),bindingStatus:'unverified',bindingUndoAvailable:false,bindingRecoveryPending:false}
  doc.draft.pages=pages.map(({id,title})=>({id,title,overlays:[],regions:{main:[{grid:'12',blocks:[{id:'content',span:12}]}]}}))
  doc.routes=Object.fromEntries(pages.map(p=>[p.id,p.route]))
  const probe=window.batchProbe={inventory,project,events:[],motion:[],mode:'normal',writes:0,undo:[],proposed:[]}
  window.addEventListener('animationstart',e=>probe.motion.push(e.animationName))
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('Not part of batch')}}})
  let receipt=''
  let serial=0
  probe.approvals=[]
  function preview(kind,ids){
    const files=ids.map(id=>{
      const record=inventory.find(row=>row.pageId===id)
      const start='  <main>Local sample '+id+'\n'
      const edits=[
        {line:1,column:1,before:'<template>\n',after:"<script setup>\nimport UiManagerLayout from '../../../src/ui-gen/"+id+".layout.vue';\n</script>\n<template>\n"},
        {line:2,column:3,before:start,after:'  <UiManagerLayout><template #content>'+start.slice(2)},
        {line:3,column:10,before:'  </main>\n',after:'  </main></template></UiManagerLayout>\n'},
      ].map(change=>kind==='bind'?change:{line:change.line===1?1:change.line+3,column:change.column,before:change.after,after:change.before})
      return {...record,reason:'ok',edits}
    })
    if(probe.mode==='wrong-path')files[0].view='app/pages/wrong.vue'
    if(probe.mode==='blocked')files[0]={...files[0],edits:[],reason:'conflict'}
    if(probe.mode==='no-change')files[0].edits=[]
    probe.proposed=ids
    // Every preview has a distinct one-use synthetic approval. Reusing A's
    // receipt for a later choice of files must fail, even in the same window.
    receipt=(++serial).toString(16).padStart(64,'0')
    probe.serial=serial
    return {kind,files,revision:probe.mode==='blocked'?null:receipt,recovery:project.bindingRecoveryPending}
  }
  window.__TAURI__={core:{async invoke(name,args={}) {
    const {op,payload,pageIds,revision,projectId}=args
    probe.events.push({name,op,pageIds,keys:Object.keys(args).sort()})
    if(name==='desktop_status')return {project:structuredClone(project),updates:'unconfigured',appVersion:'fixture'}
    if(projectId!==project.id)throw Error('INVALID_SESSION')
    if(name==='workspace_doctor')return {kind:'doctor',checks:{project:true,lock:true,layout:true,cli:true,writable:true}}
    if(op==='context')return {page:payload.pageId,view:pages.find(p=>p.id===payload.pageId).view,rows:[['content']],complete:true,notes:0}
    if(op==='binding status'){
      if(!probe.report)throw Error('PARSE_ERROR')
      const {id,view}=pages.find(p=>p.id===payload.pageId)
      const layout='src/ui-gen/'+id+'.layout.vue'
      return {pageId:id,view,layout,expectedImport:'../../../'+layout,expectedSlots:['content'],
        status:'pending',importKind:null,scope:'page',runtimeVerified:false,...probe.report}
    }
    if(op==='review pull')return {items:[],complete:true}
    if(op==='studio read')return structuredClone(doc)
    if(name==='project_binding_scan' && probe.mode==='lock')throw Error('BINDING_BUILD_LOCK')
    if(name==='project_binding_preview' && probe.mode==='transaction')throw Error('BINDING_GENERATION_PENDING')
    if(name==='project_binding_apply' && probe.mode==='unavailable')throw Error('BINDING_GENERATOR_UNAVAILABLE')
    if(name==='project_binding_scan')return {files:structuredClone(inventory)}
    if(name==='project_binding_preview')return preview('bind',pageIds)
    if(name==='project_binding_undo_preview'){
      if(probe.mode==='conflict')throw Error('CONFLICT')
      return preview('undo',probe.undo)
    }
    if(name==='project_binding_apply'||name==='project_binding_undo'){
      if(!receipt||revision!==receipt)throw Error('STALE_REVISION')
      receipt=''
      probe.approvals.push({serial,pages:[...probe.proposed]})
      if(probe.mode==='cancel'){
        await new Promise(done=>{probe.release=done})
        throw Error('operation cancelled')
      }
      if(probe.mode==='stale')throw Error('STALE_REVISION')
      const kind=name==='project_binding_apply'?'bind':'undo'
      for(const id of probe.proposed){
        const item=inventory.find(row=>row.pageId===id)
        item.reason=kind==='bind'?'bound':'ok'
      }
      probe.writes++
      probe.undo=kind==='bind'?probe.proposed:[]
      project.bindingUndoAvailable=kind==='bind'
      project.bindingRecoveryPending=false
      return {kind,pageIds:probe.proposed,undoAvailable:kind==='bind'}
    }
    throw Error('No mock for '+name)
  }}}
}
async function contrast(container){
  // Measure rendered foreground against nearest opaque, solid surface.
  const samples=await container.evaluate(root=>{
    function luminance(rgb){
      const channels=rgb.match(/[\d.]+/g).slice(0,3).map(x=>Number(x)/255)
      return channels.map((v,i)=>(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)*[.2126,.7152,.0722][i]).reduce((a,b)=>a+b,0)
    }
    return [...root.querySelectorAll('li .reason,li code,.scan-note span,.groups button,.change b,.change pre')].map(el=>{
      let b=el
      while(b && getComputedStyle(b).backgroundColor==='rgba(0, 0, 0, 0)')b=b.parentElement
      const x=luminance(getComputedStyle(el).color)
      const y=luminance(getComputedStyle(b).backgroundColor)
      return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
    })
  })
  assert(samples.length>=2)
  assert(Math.min(...samples)>=4.5,'Low contrast: '+Math.min(...samples))
  return Math.min(...samples)
}
// Resolve the background and strongest repeated glyph color inside the rendered
// text box. Native hints can ignore the input's foreground or have extra opacity.
async function placeholderSample(field){
  const frame=await field.screenshot({animations:'disabled',scale:'css'})
  return field.evaluate(async (el,png)=>{
    if(!el.matches(':placeholder-shown'))throw Error('Expected an empty field with visible hint text')
    const file=new Blob([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],{type:'image/png'})
    const bitmap=await createImageBitmap(file)
    const canvas=document.createElement('canvas')
    canvas.width=bitmap.width;canvas.height=bitmap.height
    const ctx=canvas.getContext('2d')
    ctx.drawImage(bitmap,0,0)
    bitmap.close()
    const style=getComputedStyle(el)
    const left=Math.ceil(el.clientLeft+parseFloat(style.paddingLeft))+1
    const top=Math.ceil(el.clientTop+parseFloat(style.paddingTop))+1
    const w=Math.min(200,canvas.width-left-24)
    const h=Math.min(Math.ceil(parseFloat(style.fontSize)*1.5),canvas.height-top-3)
    const {data}=ctx.getImageData(left,top,w,h)
    const colors=new Map()
    for(let i=0;i<data.length;i+=4){
      const rgb=data[i]*65536+data[i+1]*256+data[i+2]
      colors.set(rgb,(colors.get(rgb)||0)+1)
    }
    const lum=rgb=>[rgb>>16,(rgb>>8)&255,rgb&255].reduce((sum,c,i)=>{
      const v=c/255
      return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    },0)
    const hex=rgb=>'#'+rgb.toString(16).padStart(6,'0')
    const [[bg],...ink]=[...colors].sort((a,b)=>b[1]-a[1])
    const y=lum(bg)
    let ratio=1,fg=bg
    for(const [rgb,count] of ink){
      if(count<3)continue
      const v=lum(rgb)
      const contrast=(Math.max(y,v)+.05)/(Math.min(y,v)+.05)
      if(contrast>ratio){ratio=contrast;fg=rgb}
    }
    return {bg:hex(bg),fg:hex(fg),ratio:Math.floor(ratio*100)/100}
  },frame.toString('base64'))
}
export async function exerciseBindingBatch(browser,url,doc) {
  const faintHints=[]
  const folder=evidenceDir()
  for(const [width,height,lang,theme,ink,reduced] of [
    [1280,890,'zh','light','february-ink',false],[375,812,'en','dark','february-ink',true],
    [1280,860,'en','dark','swiss-ink',false],[375,812,'zh','light','swiss-ink',true],
    [768,740,'zh','dark','february-ink',true],[768,740,'en','light','february-ink',false],
  ]) {
    const page=await browser.newPage({viewport:{width,height},reducedMotion:reduced?'reduce':'no-preference'})
    const name=lang+'-'+width+'-'+theme
    const errors=[]
    const evidence={name,inventory:71,syntheticIPC:true}
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(7500)
    await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort())
    await page.addInitScript(seed,{doc,lang,theme,ink})
    const one=s=>page.locator('[data-'+s+']')
    const dialog=one('batch-dialog')
    const open=one('open-binding')
    const prepare=one('batch-prepare')
    const confirm=one('batch-apply')
    const diff=one('batch-review')
    const group=key=>page.locator('[data-binding-group="'+key+'"]')
    const row=id=>page.locator('[data-binding-row="team-'+id+'"]')
    const mode=key=>page.evaluate(m=>{window.batchProbe.mode=m},key)
    const writes=()=>page.evaluate(()=>window.batchProbe.writes)
    const focused=async locator=>assert.ok(await locator.evaluate(el=>el===document.activeElement && !!el.closest('dialog:modal') && el.getClientRects().length>0),'Expected visible focus: '+locator)
    const elapsed=()=>page.evaluate(()=>Math.round(performance.now()-window.batchProbe.start))
    const shot=async kind=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      if(await dialog.count())assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight))
      if(folder)await page.screenshot({path:join(folder,name+'-'+kind+'.png'),animations:'disabled'})
    }
    try{
      await page.goto(url+'/#/connect')
      await open.waitFor()
      await one('page-summary').waitFor()
      await page.locator('#app-splash').waitFor({state:'detached'})
      await shot('workspace')
      evidence.hints={workspace:await placeholderSample(page.locator('.catalog .filter input'))}
      const summary=await one('page-summary').innerText()
      assert.doesNotMatch(summary,/1 sections|Project theme:|项目主题：/)
      await one('check-binding').press('Enter')
      await one('binding-error').filter({hasText:/语法|syntax/}).waitFor()
      const checkPage=async report=>{
        await page.evaluate(value=>{window.batchProbe.report=value},report)
        await one('check-binding').press('Enter')
        const result=page.locator('[data-binding-error],[data-source-result]').first()
        await result.waitFor()
        return result
      }
      const syntax=await checkPage({reason:'syntax',issue:'missing-end-tag',line:8,column:4})
      evidence.sourceIssuePosition=await one('binding-location').count()
      await syntax.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      if(folder)await page.screenshot({path:join(folder,name+'-syntax.png'),animations:'disabled'})
      assert.equal(evidence.sourceIssuePosition,1)
      evidence.sourceClearance=await one('check-binding').evaluate(el=>{
        const ring=getComputedStyle(el)
        const halo=parseFloat(ring.outlineOffset)+parseFloat(ring.outlineWidth)
        const r=el.getBoundingClientRect()
        const fragments=[...el.parentElement.querySelector('small').getClientRects()]
        return {
          focused:el.matches(':focus-visible')&&halo>=2,
          minGap:Math.floor(Math.min(...fragments.map(s=>Math.max(s.top-r.bottom,s.left-r.right)))-halo),
          stacked:fragments.every(s=>s.top>=r.bottom)
        }
      })
      assert.ok(evidence.sourceClearance.focused&&evidence.sourceClearance.minGap>=2,JSON.stringify(evidence.sourceClearance))
      if(width===375)assert.ok(evidence.sourceClearance.stacked)
      assert.match(await one('binding-location').innerText(),/team-0.*8.*4/s)
      assert.match(await syntax.innerText(),/结束标签|Missing end tag/)
      const diagnostics=[
        ['syntax','invalid-script',/脚本|script/],
        ['syntax','invalid-template',/模板|template/],
        ['unsupported','unsupported-block',/预处理器|preprocessor/],
        ['unsupported','dynamic-slot',/动态|dynamic/],
        ['unsupported','analysis-incomplete',/静态分析|Static analysis/],
        ['import','wrong-import',/其他文件|different file/],
        ['slots','slot-mismatch',/重复项|duplicate/],
      ]
      for(const [reason,issue,message] of diagnostics){
        const positioned=!['analysis-incomplete','unsupported-block'].includes(issue)
        const outcome=await checkPage({reason,issue,...(positioned?{line:13,column:6}:{}),raw:'DO_NOT_DISPLAY_RAW'})
        assert.match(await outcome.innerText(),message)
        assert.doesNotMatch(await outcome.innerText(),/DO_NOT_DISPLAY_RAW/)
        assert.equal(await outcome.locator('[data-binding-location]').count(),positioned?1:0)
        if(issue==='wrong-import')assert.match(await outcome.innerText(),/src\/ui-gen\/team-0\.layout\.vue/)
        if(issue==='slot-mismatch')assert.match(await outcome.innerText(),/content/)
      }
      for(const detail of [{issue:'<raw>'},{issue:'missing-end-tag',line:0},{issue:'unsupported-block',column:2}]){
        const outcome=await checkPage({reason:'syntax',line:8,column:1,...detail})
        assert.equal(await one('binding-location').count(),0)
        assert.doesNotMatch(await outcome.innerText(),/<raw>/)
      }
      evidence.diagnosticCases=1+diagnostics.length+3
      await checkPage({reason:'syntax',issue:'missing-end-tag',line:8,column:4})
      assert.equal(await page.evaluate(()=>window.batchProbe.events.filter(e=>e.name.startsWith('project_binding')).length),0)
      await open.focus()
      await page.evaluate(()=>{window.batchProbe.start=performance.now()})
      await open.press('Enter')
      await group('ready').waitFor()
      evidence.scanToListMs=await elapsed()
      assert.ok(await page.locator('#binding-title').evaluate(el=>el===document.activeElement))
      for(const [kind,count] of Object.entries({all:71,ready:64,bound:1,manual:2,blocked:4,selected:0})){
        assert.equal((await group(kind).locator('span').textContent()).trim(),String(count))
      }
      assert.equal(await row(1).locator('input').count(),0)
      assert.equal(await row(2).locator('input').count(),0)
      assert.match(await row(2).innerText(),/语法|syntax/)
      assert(await prepare.isDisabled())
      await shot('inventory')
      evidence.hints.binding=await placeholderSample(one('batch-query'))
      evidence.layout=await dialog.evaluate(el=>{
        const rect=node=>node.getBoundingClientRect()
        const buttons=[...el.querySelectorAll('[data-binding-group]')]
        const box=rect(el.querySelector('input[type=checkbox]'))
        const first=el.querySelector('[data-binding-row]')
        const scroller=el.querySelector('.batch-body')
        const ctx=document.createElement('canvas').getContext('2d')
        ctx.fillStyle=getComputedStyle(el,'::backdrop').backgroundColor
        ctx.fillRect(0,0,1,1)
        return {
          backdrop:[...ctx.getImageData(0,0,1,1).data],
          filterRows:[...new Set(buttons.map(b=>rect(b).top))].map(y=>buttons.filter(b=>rect(b).top===y).length),
          target:Math.round(Math.min(box.width,box.height)),
          titlePathAligned:Math.abs(rect(first.querySelector('bdi')).left-rect(first.querySelector('code')).left)<1,
          horizontalOverflow:scroller.scrollWidth-scroller.clientWidth,
          rowHeight:Math.round(rect(first).height),
          completeRows:[...el.querySelectorAll('[data-binding-row]')].filter(node=>rect(node).bottom<=rect(scroller).bottom).length,
          firstPageFits:rect(el.querySelector('.pager')).bottom<=rect(scroller).bottom,
          labelsAligned:Math.abs(rect(first.querySelector('.reason')).left-rect(first.querySelector('.view-target')).left)<1
        }
      })
      assert.ok(evidence.layout.target>=24&&evidence.layout.titlePathAligned,JSON.stringify(evidence.layout))
      assert.ok(evidence.layout.horizontalOverflow<=1)
      if(width===375){
        assert.deepEqual(evidence.layout.filterRows,[3,3])
        assert.ok(evidence.layout.labelsAligned&&evidence.layout.completeRows>=3)
      }
      if(theme==='dark'){
        const [r,g,b,a]=evidence.layout.backdrop
        assert.ok(Math.max(r,g,b)<48&&a>128,'Dark backdrops must dim, not brighten the workspace')
      }
      evidence.minimumListContrast=await contrast(dialog)
      const movement=locator=>locator.evaluate(el=>{
        const s=getComputedStyle(el)
        return {name:s.animationName,ms:Math.round(parseFloat(s.animationDuration)*(s.animationDuration.endsWith('ms')?1:1000))}
      })
      const step=async (locator,name,ms)=>{
        const measured=await movement(locator)
        assert.deepEqual(measured,reduced?{name:'none',ms:0}:{name,ms})
        return measured
      }
      evidence.steps={open:await step(dialog,'inspect-open',180)}
      // Emulate only this renderer. Keep system settings and the product theme intact.
      if(width===375 || width===1280){
        await page.emulateMedia({forcedColors:'active',reducedMotion:'no-preference'})
        try {
          await group('all').press('Enter')
          const state=await group('all').evaluate(el=>{
            const s=getComputedStyle(el)
            return {
              highContrast:matchMedia('(forced-colors: active)').matches,
              active:el===document.activeElement&&el.matches(':focus-visible'),
              independentSelection:s.textDecorationLine.includes('underline'),
              outline:s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>=2&&parseFloat(s.outlineOffset)>0,
            }
          })
          assert.ok(Object.values(state).every(Boolean),JSON.stringify(state))
          evidence.highContrast=state
          assert.equal((await movement(dialog)).name,'none')
          await shot('contrast')
          // Compare real glyph pixels, not just CSS. Blink can paint a solid
          // Canvas backplate behind HighlightText in forced colors.
          const frame=await page.screenshot({animations:'disabled'})
          evidence.glyphRange=await page.evaluate(async png=>{
            const file=new Blob([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],{type:'image/png'})
            const bitmap=await createImageBitmap(file)
            const scale=bitmap.width/innerWidth
            const canvas=document.createElement('canvas')
            canvas.width=bitmap.width;canvas.height=bitmap.height
            const ctx=canvas.getContext('2d',{willReadFrequently:true})
            ctx.drawImage(bitmap,0,0)
            bitmap.close()
            const spread=selector=>{
              const walker=document.createTreeWalker(document.querySelector(selector),NodeFilter.SHOW_TEXT)
              for(let node=walker.nextNode();node;node=walker.nextNode()){
                const s=node.textContent
                if(!s.trim())continue
                const range=document.createRange()
                range.setStart(node,s.length-s.trimStart().length)
                range.setEnd(node,s.trimEnd().length)
                const rect=range.getBoundingClientRect()
                if(rect.width<8||rect.height<8)continue
                const left=Math.ceil(rect.left*scale)+1,top=Math.ceil(rect.top*scale)+1
                const right=Math.floor(rect.right*scale)-1,bottom=Math.floor(rect.bottom*scale)-2
                const {data}=ctx.getImageData(left,top,right-left,bottom-top)
                let high=0,low=255
                for(let i=0;i<data.length;i+=4){
                  const y=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2]
                  high=Math.max(high,y);low=Math.min(low,y)
                }
                return Math.round(high-low)
              }
              return 0
            }
            const values={filter:spread('[data-binding-group="all"]'),action:spread('[data-batch-prepare]')}
            if(innerWidth>=1280)values.rail=spread('#primary-rail a[aria-current=page] .rail-label')
            return values
          },frame.toString('base64'))
          assert.ok(Object.values(evidence.glyphRange).every(n=>n>=48),JSON.stringify(evidence.glyphRange))
        }finally{
          await page.emulateMedia({forcedColors:'none',reducedMotion:reduced?'reduce':'no-preference'})
        }
      }
      const issueCheck=row(2).locator('[data-batch-reason-check]')
      await row(0).locator('input').press('Space')
      await issueCheck.press('Enter')
      const position=row(2).locator('[data-binding-location]')
      await position.waitFor()
      await focused(issueCheck)
      assert.match(await position.innerText(),/team-2.*8.*4/s)
      assert.equal(await row(2).locator('input').count(),0)
      assert.ok(await row(0).locator('input').isChecked())
      assert.equal(await writes(),0)
      await position.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await shot('diagnosis')
      evidence.checkGap=await issueCheck.evaluate(el=>Math.round(el.getBoundingClientRect().top-el.closest('li').querySelector('.reason').getBoundingClientRect().bottom))
      assert.ok(evidence.checkGap>=6,'Leave enough room for the focus ring under the diagnosis')
      await row(0).locator('input').press('Space')
      await one('batch-help').evaluate(el=>{
        window.batchProbe.helpStarts=0
        el.addEventListener('animationstart',e=>{
          if(e.animationName==='field-unfold')window.batchProbe.helpStarts++
        })
      })
      await one('batch-help').locator('summary').press('Enter')
      assert.match(await one('batch-help').innerText(),/content/)
      evidence.steps.help=await step(one('batch-help').locator('div').first(),'field-unfold',140)
      assert.match(await one('batch-help').innerText(),/动态指令|dynamic directives/)
      // Do not close the disclosure before its first painted frame.
      if(!reduced)await page.waitForFunction(()=>window.batchProbe.helpStarts>0)
      else await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
      evidence.helpStarts=await page.evaluate(()=>window.batchProbe.helpStarts)
      assert.equal(evidence.helpStarts,reduced?0:1)
      await page.keyboard.press('Enter')
      await group('ready').press('Enter')
      // Never interpolate foreground and background through an unreadable midpoint.
      evidence.atomicSelection=await group('ready').evaluate(el=>{
        const cs=getComputedStyle(el)
        return cs.transitionDuration==='0s'||!/(^|,\s*)(all|color|background(?:-color)?)(,|$)/.test(cs.transitionProperty)
      })
      assert.ok(evidence.atomicSelection)
      const capacity=one('batch-limit')
      const pager=dialog.locator('.pager')
      const bulk=one('batch-select')
      await row(0).locator('input').press('Space')
      await pager.getByRole('button',{name:/下一页|Next/}).press('Enter')
      await row(12).waitFor()
      assert.ok(await bulk.isDisabled())
      assert.equal(await one('binding-row').locator('input:enabled').count(),5)
      assert.equal(await one('binding-row').locator('input:checked').count(),0)
      assert.equal(await group('selected').locator('span').innerText(),'1')
      await shot('selection-room')
      assert.equal(await capacity.count(),1,'A disabled page action needs to explain the remaining selection limit')
      assert.equal(await bulk.getAttribute('aria-describedby'),await capacity.getAttribute('id'))
      evidence.selectionRoom=await capacity.innerText()
      assert.match(evidence.selectionRoom,/5.*4/)
      await row(12).locator('input').press('Space')
      evidence.reducedRoom=await capacity.innerText()
      assert.match(evidence.reducedRoom,/4.*3/)
      assert.equal(await group('selected').locator('span').innerText(),'2')
      await row(12).locator('input').press('Space')
      await pager.getByRole('button',{name:/上一页|Previous/}).press('Enter')
      await row(0).locator('input').press('Space')
      assert.equal(await capacity.count(),0)
      assert.ok(await bulk.isEnabled())
      await one('batch-select').press('Enter')
      await focused(row(0).locator('input'))
      assert.equal((await one('binding-row').locator('input:checked').count()),5)
      const search=one('batch-query')
      await search.fill('team-62')
      assert(await row(62).locator('input').isDisabled())
      const composingEnter=()=>search.evaluate(el=>{
        const e=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',isComposing:true,bubbles:true,cancelable:true})
        el.dispatchEvent(e)
        return {composing:e.isComposing,prevented:e.defaultPrevented,inSearch:document.activeElement===el}
      })
      const ime=await composingEnter()
      await search.press('Enter')
      const onReturnAction=await row(62).locator('.view-target').evaluate(el=>document.activeElement===el)
      await page.keyboard.press('Enter')
      const openAfterEnter=await dialog.isVisible()
      evidence.fullEnter={ime,onReturnAction,openAfterEnter,writes:await writes(),
        selected:openAfterEnter?Number(await group('selected').locator('span').innerText()):0}
      await shot('full-enter')
      evidence.fullLimit=await capacity.innerText()
      assert.match(evidence.fullLimit,/已选满 5 页|limit of 5 pages/)
      assert.equal(await row(62).locator('input').getAttribute('aria-describedby'),await capacity.getAttribute('id'))
      assert.deepEqual(evidence.fullEnter,{
        ime:{composing:true,prevented:false,inSearch:true},onReturnAction:false,openAfterEnter:true,writes:0,selected:5
      })
      await focused(search)
      await one('batch-clear').press('Enter')
      await focused(search)
      assert.equal(await capacity.count(),0)
      assert.ok(await row(62).locator('input').isEnabled())
      await search.fill('')
      await row(0).locator('input').press('Space')
      await row(8).locator('input').press('Space')
      await group('selected').press('Enter')
      await row(0).locator('input').focus()
      await page.keyboard.press('Space')
      await focused(row(8).locator('input'))
      await page.keyboard.press('Space')
      await focused(search)
      assert.equal(await one('binding-row').count(),0)
      await group('ready').press('Enter')
      await group('bound').press('Enter')
      await search.fill('team-1/')
      await row(1).waitFor()
      await search.press('Enter')
      await focused(search)
      await group('ready').press('Enter')
      await search.fill('team-62\\index.vue')
      assert.deepEqual(await composingEnter(),{composing:true,prevented:false,inSearch:true})
      await search.press('Enter')
      const checkbox=row(62).locator('input')
      assert.ok(await checkbox.evaluate(el=>el===document.activeElement))
      await checkbox.press('Space')
      assert(await checkbox.isChecked())
      await search.fill('not a page')
      assert.equal(await one('binding-row').count(),0)
      await page.evaluate(()=>{window.batchProbe.start=performance.now()})
      await prepare.press('Enter')
      await diff.waitFor()
      evidence.previewToDiffMs=await elapsed()
      assert.equal(await writes(),0)
      assert.equal(await diff.locator('pre').count(),6)
      assert.equal(await diff.getByRole('group',{name:/team-62\/index.vue.*2.*(修改前|Before)/}).count(),1)
      assert.equal(await diff.locator('pre span').count(),0)
      assert.match(await diff.locator('pre').nth(1).textContent(),/import UiManagerLayout.*team-62\.layout\.vue/)
      assert.equal(await diff.locator('pre').nth(2).textContent(),'  <main>Local sample team-62\n')
      assert.match(await diff.locator('pre').nth(3).textContent(),/#content/)
      assert.match(await diff.locator('pre').last().textContent(),/<\/UiManagerLayout>/)
      const safety=async kind=>{
        const metrics=await dialog.evaluate(el=>{
          const body=el.querySelector('.batch-body').getBoundingClientRect()
          const cta=el.querySelector('[data-batch-apply]').getBoundingClientRect()
          const notice=el.querySelector('[data-batch-safety]')
          const legacy=el.querySelector('[data-batch-review] p:last-child')
          const note=(notice||legacy).getBoundingClientRect()
          const back=el.querySelector('[data-batch-back]').getBoundingClientRect()
          const visible=note.left>=0&&note.right<=innerWidth&&note.bottom<=innerHeight&&note.top>=0
          // The note spans the row above both controls on narrow screens.
          // At desktop widths it directly precedes the button pair, aligned to their centre.
          const above=note.bottom<=cta.top&&cta.top-note.bottom<=24&&note.right>cta.left
          const beside=note.right<=back.left&&back.left-note.right<=24&&Math.abs(note.top+note.bottom-cta.top-cta.bottom)<=3
          return {visible,overshoot:Math.max(0,Math.ceil(note.bottom-(notice?innerHeight:body.bottom))),
            adjacent:!!notice&&notice.parentElement===el.querySelector('[data-batch-apply]').parentElement&&(above||beside),
            ctaVisible:cta.bottom<=innerHeight&&cta.top>=0,bodyPx:Math.round(body.height)}
        })
        evidence[kind+'Safety']=metrics
        assert.ok(metrics.ctaVisible&&metrics.visible&&metrics.adjacent,kind+': missing approval context '+JSON.stringify(metrics))
        if(kind!=='recovery')assert.ok(metrics.bodyPx>=300,kind+': constrained review area')
        assert.equal(await confirm.getAttribute('aria-describedby'),'binding-approval')
        const note=await one('batch-safety').innerText()
        assert.match(note,/系统确认|system approval/i)
        if(kind==='review')assert.match(note,/临时副本|temporary copies/)
        if(kind==='recovery')assert.match(note,/不改源码|No source changes/)
        await shot(kind)
      }
      evidence.steps.review=await step(diff,'review-enter',180)
      assert.equal((await movement(diff.locator('.change').first())).name,'none')
      assert.match(await diff.locator('.after b').first().innerText(),/绑定后|After binding/)
      await safety('review')
      evidence.minimumDiffContrast=await contrast(dialog)
      evidence.diffLayout=await diff.evaluate(el=>{
        const before=el.querySelector('.before'),after=el.querySelector('.after')
        const first=before.getBoundingClientRect(),second=after.getBoundingClientRect()
        return {stacked:second.top>=first.bottom,aligned:Math.abs(second.top-first.top)<1,
          afterMarker:parseFloat(getComputedStyle(after).borderInlineStartWidth),
          overflows:[...el.querySelectorAll('pre')].some(node=>node.scrollWidth>node.clientWidth+1)}
      })
      assert.ok(width===375?evidence.diffLayout.stacked:evidence.diffLayout.aligned)
      assert.ok(!evidence.diffLayout.overflows&&evidence.diffLayout.afterMarker>=2)
      const disclosure=diff.locator('summary')
      await disclosure.press('Enter')
      await disclosure.press('Enter')
      assert.ok(await disclosure.evaluate(el=>el===document.activeElement))
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
      const motion=await page.evaluate(()=>window.batchProbe.motion)
      evidence.motion=[...new Set(motion.filter(a=>['route-arrive','inspect-open','field-unfold','review-enter'].includes(a)))]
      for(const key of ['route-arrive','inspect-open','field-unfold','review-enter'])assert.equal(evidence.motion.includes(key),!reduced,key+' '+name)
      await page.keyboard.press('Escape')
      assert.equal(await diff.count(),0)
      assert.equal(await dialog.locator('pre').count(),0)
      await page.keyboard.press('Escape')
      assert.equal(await dialog.count(),0)
      assert.ok(await open.evaluate(el=>el===document.activeElement))
      assert.equal(await writes(),0)
      await open.press('Enter')
      async function selectFirst(){
        await row(0).locator('input').press('Space')
        await prepare.press('Enter')
      }
      // A marker can precede a scan, appear during review, or become unreadable at commit.
      const generator={}
      for(const state of ['lock','transaction','unavailable']){
        await mode(state)
        if(state==='lock')await one('batch-refresh').press('Enter')
        else await selectFirst()
        if(state==='unavailable')await confirm.press('Enter')
        const alert=one('batch-error')
        await alert.waitFor()
        generator[state]=await alert.innerText()
        assert.equal(await prepare.isDisabled(),true)
        assert.equal(await row(0).count(),0)
        assert.equal(await alert.getAttribute('role'),'alert')
        assert.equal(await dialog.locator('pre').count(),0)
        assert.equal(await confirm.count(),0)
        assert.equal(await writes(),0)
        await shot('generator-'+state)
        await mode('normal')
        await one('batch-refresh').press('Enter')
        await row(0).waitFor()
        assert.equal(await alert.count(),0)
        assert.equal(await prepare.isDisabled(),true)
      }
      evidence.generator=generator
      assert.ok(/构建锁|build lock/i.test(generator.lock) && /等待|wait/i.test(generator.lock) &&
        /生成事务|generation record/i.test(generator.transaction) && /恢复|recover/i.test(generator.transaction) &&
        /生成器|generator/i.test(generator.unavailable) && /权限|permission/i.test(generator.unavailable),
        'Generator blockers need distinct guidance: '+JSON.stringify(generator))
      assert.doesNotMatch(Object.values(generator).join(' '),/文件已被其他操作修改|Files have changed|BINDING_|锁已失效|abandoned lock/i)
      for(const fault of ['wrong-path','blocked','no-change']){
        await mode(fault)
        await selectFirst()
        await one('batch-error').waitFor()
        assert.equal(await confirm.count(),0)
        assert.equal(await writes(),0)
        await one('batch-refresh').press('Enter')
      }
      const live=await one('batch-live').elementHandle()
      assert.equal(await live.getAttribute('aria-atomic'),'true')
      await mode('cancel')
      await selectFirst()
      await confirm.press('Enter')
      await one('batch-live').filter({hasText:/等待系统|Waiting for/}).waitFor({state:'attached'})
      assert.match(await live.textContent(),/等待系统|Waiting for/)
      await focused(page.locator('#binding-title'))
      assert.equal(await dialog.locator('pre').count(),0)
      await page.evaluate(()=>window.batchProbe.release())
      await one('batch-notice').filter({hasText:/已取消|Cancelled/}).waitFor()
      assert.match(await live.textContent(),/已取消|Cancelled/)
      assert.equal(await writes(),0)
      assert.equal(await dialog.locator('pre').count(),0)
      await mode('stale')
      await selectFirst()
      await confirm.press('Enter')
      await one('batch-error').filter({hasText:/过期|expired/}).waitFor()
      assert.equal(await one('batch-error').getAttribute('role'),'alert')
      assert.equal(await writes(),0)
      await mode('normal')
      await one('batch-refresh').press('Enter')
      await group('ready').press('Enter')
      await one('batch-select').press('Enter')
      await prepare.press('Enter')
      await confirm.waitFor()
      assert.equal(await one('batch-file').count(),5)
      const files=diff.locator('summary')
      await files.first().focus()
      await page.keyboard.press('Space')
      await focused(files.first())
      await page.keyboard.press('Tab')
      await focused(files.nth(1))
      await page.keyboard.press('Shift+Tab')
      await focused(files.first())
      await one('batch-back').focus()
      await page.keyboard.press('Tab')
      await focused(confirm)
      await page.keyboard.press('Tab')
      await focused(one('batch-close'))
      await page.keyboard.press('Shift+Tab')
      await focused(confirm)
      assert.equal(await writes(),0)
      await confirm.press('Enter')
      await one('batch-notice').filter({hasText:/已写入|written/}).waitFor()
      assert.equal(await writes(),1)
      assert.equal(await group('bound').locator('span').innerText(),'6')
      evidence.sourceVsBuild=await one('batch-verification').count()
      evidence.hasPreviewStep=await one('batch-preview').count()
      assert.equal(evidence.sourceVsBuild,1)
      assert.equal(evidence.hasPreviewStep,1)
      assert.match(await one('batch-source-count').innerText(),/^6 /)
      evidence.buildRecord=await one('batch-history').innerText()
      assert.match(evidence.buildRecord,/暂无匹配的构建记录|No matching build record/i)
      assert.doesNotMatch(evidence.buildRecord,/71|待核实|pending/i)
      await shot('applied')
      if(width===375){
        evidence.previewAligned=await dialog.evaluate(el=>{
          const a=el.querySelector('[data-batch-page]').getBoundingClientRect()
          const b=el.querySelector('[data-batch-preview]').getBoundingClientRect()
          return b.top>=a.bottom&&Math.abs(a.left-b.left)<1&&Math.abs(a.width-b.width)<1
        })
        assert.ok(evidence.previewAligned)
      }
      // Binding source does not make an imported file an adapter-backed page.
      const handoff=await one('batch-preview').innerText()
      const nextTip=await page.locator('#binding-preview-tip').innerText()
      await one('batch-page').selectOption('team-8')
      await one('batch-preview').press('Enter')
      await one('review-file').filter({hasText:'team-8/'}).waitFor()
      await shot('preview')
      evidence.importedReview={handoff,ports:await one('preview-port').count(),connect:await one('preview-connect').count(),
        guide:await one('preview-imported').count()}
      assert.deepEqual(evidence.importedReview,{handoff:lang==='zh'?'查看结构并批注':'Review structure and annotate',ports:0,connect:0,guide:1},
        'Source-bound imported pages must not offer a Vite port')
      assert.doesNotMatch(nextTip,/Vite|端口|\bport\b/i)
      assert.match(await one('preview-imported').innerText(),/实际路由|actual route/i)
      assert.ok(await page.locator('.structure').evaluate(el=>el===document.activeElement))
      await page.locator('[data-canvas-block]').first().waitFor()
      assert.equal(await page.evaluate(()=>window.batchProbe.events.some(e=>e.name==='project_preview')),false)
      assert.equal(await writes(),1)
      await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
      await page.locator('[data-project-page="team-8"][aria-pressed="true"]').waitFor()
      await open.press('Enter')
      await group('bound').waitFor()
      assert.equal(await diff.count(),0)
      await mode('conflict')
      await one('batch-undo').press('Enter')
      await one('batch-error').filter({hasText:/修改|changed/}).waitFor()
      assert.equal(await confirm.count(),0)
      await mode('normal')
      await one('batch-undo').press('Enter')
      await confirm.waitFor()
      assert.equal(await one('batch-file').count(),5)
      assert.match(await diff.locator('pre').nth(2).textContent(),/#content/)
      assert.equal(await writes(),1)
      evidence.steps.undo=await step(diff,'review-return',180)
      assert.match(await diff.locator('.after b').first().innerText(),/撤回后|After undo/)
      await safety('undo')
      await confirm.press('Enter')
      await one('batch-notice').filter({hasText:/已撤回|Undone/}).waitFor()
      assert.equal(await writes(),2)
      assert.equal(await one('batch-preview').count(),0)
      assert.match(await one('batch-source-count').innerText(),/^1 /)
      assert.equal(await one('batch-history').innerText(),evidence.buildRecord)
      assert.equal(await group('bound').locator('span').innerText(),'1')
      assert.equal(await one('batch-undo').count(),0)
      const events=await page.evaluate(()=>window.batchProbe.events)
      const mutations=events.filter(e=>['project_binding_undo','project_binding_apply'].includes(e.name))
      assert.equal(mutations.length,5) // Includes one simulated blocked generator check, with no write.
      assert(mutations.every(e=>e.keys.join(',')==='projectId,revision'))
      assert(events.filter(e=>e.name==='project_binding_preview').every(e=>e.pageIds.length<=5&&e.pageIds.length>=1))
      assert(!events.some(e=>e.name==='project_skill_install'||e.op==='studio apply'))
      assert(!await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('Local sample')))
      const winPath='APP\\pages\\Team-62\\index.Vue'
      await search.fill(winPath)
      assert.equal(await one('binding-row').count(),1)
      await row(62).locator('button').press('Enter')
      await dialog.waitFor({state:'detached'})
      assert.ok(await page.locator('#page-title').evaluate(el=>el===document.activeElement))
      const visibleSelection=async (id,kind)=>{
        const current=page.locator('[data-project-page="'+id+'"][aria-pressed="true"]')
        await current.waitFor()
        await shot(kind)
        const state=await current.evaluate(el=>{
          const list=el.parentElement
          const item=el.getBoundingClientRect()
          const box=list.getBoundingClientRect()
          const x=item.left-box.left-list.clientLeft,y=item.top-box.top-list.clientTop
          return {
            horizontal:list.scrollWidth>list.clientWidth,
            vertical:list.scrollHeight>list.clientHeight,
            clippedX:Math.round(Math.max(-x,x+item.width-list.clientWidth,0)),
            clippedY:Math.round(Math.max(-y,y+item.height-list.clientHeight,0)),
            stoleFocus:list.contains(document.activeElement)
          }
        })
        return state
      }
      evidence.jumpSelection=await visibleSelection('team-62','jump-selection')
      assert.ok(await page.locator('#page-title').evaluate(el=>el===document.activeElement))
      await one('connect-agent').press('Enter')
      await page.locator('[data-agent-page]').selectOption('team-62')
      await one('agent-probe').filter({hasText:'team-62'}).waitFor()
      await page.locator('#agent-heading').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}))
      await shot('agent')
      await page.locator('#primary-rail a[href$="/studio"]').press('Enter')
      await one('current-view').filter({hasText:'team-62/'}).waitFor()
      await shot('studio')
      const siteSearch=one('studio-filter')
      evidence.hints.site=await placeholderSample(siteSearch)
      await page.locator('[data-inspector=proposal]').click()
      evidence.hints.brief=await placeholderSample(one('design-brief'))
      for(const [field,sample] of Object.entries(evidence.hints)){
        if(sample.ratio<4.5)faintHints.push({name,field,...sample})
      }
      const siteCount=page.locator('.page-map .page-count[role="status"]')
      evidence.siteSearch=await siteSearch.evaluate(el=>{
        const s=getComputedStyle(el),ctx=document.createElement('canvas').getContext('2d')
        ctx.font=s.fontSize+' '+s.fontFamily
        return {
          available:Math.floor(el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)),
          needed:Math.ceil(ctx.measureText(el.placeholder).width)
        }
      })
      assert.ok(evidence.siteSearch.available>=evidence.siteSearch.needed+16,'Site search placeholder clipped')
      assert.equal(await siteCount.innerText(),lang==='zh'?'共 71 页':'71 pages')
      await siteSearch.fill('team-14/')
      assert.equal(await siteCount.innerText(),lang==='zh'?'匹配 1 页':'1 match')
      assert.equal(await one('studio-pages').locator('[aria-current=page]').count(),0)
      assert.match(await one('current-view').innerText(),/team-62\//)
      await siteSearch.fill('no-match/')
      assert.equal(await siteCount.innerText(),lang==='zh'?'匹配 0 页':'0 matches')
      assert.equal(await one('studio-pages').count(),0)
      assert.match(await one('current-view').innerText(),/team-62\//)
      await page.locator('.page-map').getByRole('button',{name:/清空筛选|Clear filter/}).press('Enter')
      assert.equal(await siteSearch.inputValue(),'')
      assert.ok(await siteSearch.evaluate(el=>document.activeElement===el))
      assert.equal(await one('studio-pages').locator('[aria-current=page]').getAttribute('data-studio-page-option'),'team-62')
      assert.equal(await siteCount.innerText(),lang==='zh'?'共 71 页':'71 pages')
      await one('studio-filter').fill(winPath)
      assert.equal(await siteCount.innerText(),lang==='zh'?'匹配 1 页':'1 match')
      assert.equal(await one('studio-pages').locator('[aria-current=page]').getAttribute('data-studio-page-option'),'team-62')
      await page.locator('[data-workbench-mode=review]').press('Enter')
      await one('review-file').filter({hasText:'team-62/'}).waitFor()
      await shot('annotations')
      await page.locator('[data-studio-page-option=team-14]').click()
      await one('review-file').filter({hasText:'team-14/'}).waitFor()
      await page.locator('[data-workbench-mode=edit]').press('Enter')
      await one('current-view').filter({hasText:'team-14/'}).waitFor()
      assert.equal(await one('studio-filter').inputValue(),'')
      assert.equal(await one('studio-pages').locator('[aria-current=page]').getAttribute('data-studio-page-option'),'team-14')
      await page.locator('#primary-rail a[href$="/connect"]').press('Enter')
      await page.locator('[data-project-page="team-14"][aria-pressed="true"]').waitFor()
      evidence.returnSelection=await visibleSelection('team-14','return-selection')
      const workspaceSearch=page.locator('.catalog .filter input')
      await workspaceSearch.fill(winPath)
      await shot('workspace-path')
      evidence.workspaceMatches=await page.locator('[data-project-page]').evaluateAll(nodes=>nodes.map(n=>n.dataset.projectPage))
      assert.deepEqual(evidence.workspaceMatches,['team-62'])
      await workspaceSearch.press('Enter')
      await page.locator('[data-project-page="team-62"][aria-pressed="true"]').waitFor()
      assert.ok(await page.locator('.design-intent textarea').evaluate(el=>el===document.activeElement))
      await workspaceSearch.fill('no\\such\\page.vue')
      await workspaceSearch.press('Enter')
      assert.equal(await page.locator('[data-project-page]').count(),0)
      await workspaceSearch.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      const scrollBefore=await page.evaluate(()=>window.scrollY)
      await workspaceSearch.fill('')
      await page.locator('[data-project-page="team-62"][aria-pressed="true"]').waitFor()
      evidence.clearedSelection=await visibleSelection('team-62','clear-selection')
      assert.ok(await workspaceSearch.evaluate(el=>el===document.activeElement))
      evidence.clearScrollDelta=await page.evaluate(y=>Math.round(window.scrollY-y),scrollBefore)
      const samples=[evidence.jumpSelection,evidence.returnSelection,evidence.clearedSelection]
      assert.ok(samples.every(s=>!s.stoleFocus&&s.clippedX<=1&&s.clippedY<=1),name+' '+JSON.stringify(samples))
      assert.ok(Math.abs(evidence.clearScrollDelta)<=1,name+' selecting a page must only scroll the list: '+evidence.clearScrollDelta)
      await workspaceSearch.fill('team-14/')
      await workspaceSearch.press('Enter')
      await workspaceSearch.fill('')
      await page.locator('[data-project-page="team-14"][aria-pressed="true"]').waitFor()
      assert.equal(await writes(),2)
      {
        await page.evaluate(()=>{
          const probe=window.batchProbe
          probe.undo=['team-0']
          probe.project.bindingRecoveryPending=true
          probe.mode='no-change'
        })
        await page.getByRole('button',{name:/刷新上下文|Refresh context/}).press('Enter')
        await open.filter({hasText:/恢复|Recover/}).waitFor()
        await open.press('Enter')
        await one('batch-undo').waitFor()
        assert.equal(await prepare.count(),0)
        await one('batch-undo').press('Enter')
        await confirm.waitFor()
        assert.match(await diff.innerText(),/文件未发生变化|File unchanged/)
        evidence.steps.recovery=await movement(diff)
        assert.equal(evidence.steps.recovery.name,'none')
        await safety('recovery')
        assert.equal(await dialog.locator('pre').count(),0)
        await confirm.press('Enter')
        await one('batch-notice').waitFor()
        assert.equal(await writes(),3)
        assert.match(await one('batch-notice').innerText(),/源码没有变化|Source unchanged/)
        await page.keyboard.press('Escape')
      }
      // A completed approval is scoped to its files. A second batch must be
      // independently reviewed after every dismissal and every native refusal.
      {
        await mode('normal')
        await open.press('Enter')
        const approvalState=()=>page.evaluate(()=>{
          const p=window.batchProbe
          return {writes:p.writes,undo:p.undo,
            a:p.inventory[0].reason,b:p.inventory[8].reason,
            approvals:p.approvals.slice(p.startAt),serial:p.serial}
        })
        await page.evaluate(()=>{const p=window.batchProbe;p.startAt=p.approvals.length})
        await selectFirst()
        await confirm.press('Enter')
        await one('batch-notice').filter({hasText:/已写入|written/}).waitFor()
        const a=await approvalState()
        assert.deepEqual(a,{writes:4,undo:['team-0'],a:'bound',b:'ok',approvals:[{serial:a.serial,pages:['team-0']}],serial:a.serial})
        await search.fill('team-8/')
        await row(8).locator('input').press('Space')
        await page.evaluate(()=>{
          document.addEventListener('keydown',event=>{
            if(event.key!=='Escape')return
            const section=document.querySelector('[data-batch-review="bind"]')
            if(!section)return
            window.batchProbe.escape={id:section.querySelector('[data-batch-file]').dataset.batchFile,
              motion:getComputedStyle(section).animationName,
              running:section.getAnimations().some(a=>a.playState==='running')}
          },{capture:true})
        })
        await prepare.press('Enter')
        await page.keyboard.press('Escape')
        const escaped=await page.evaluate(()=>window.batchProbe.escape)
        assert.equal(escaped.id,'team-8')
        assert.equal(escaped.motion,reduced?'none':'review-enter')
        assert.equal(escaped.running,!reduced)
        const settled=async()=>{
          await diff.waitFor({state:'detached'})
          await focused(page.locator('#binding-title'))
          assert.equal(await confirm.count(),0)
          assert.equal(await dialog.locator('pre').count(),0)
          assert.equal(await one('batch-verification').count(),0)
          assert.equal(await one('batch-preview').count(),0)
          return approvalState()
        }
        const afterEsc=await settled()
        assert.deepEqual(afterEsc,{...a,serial:a.serial+1})
        await prepare.press('Enter')
        await one('batch-back').press('Enter')
        const afterBack=await settled()
        assert.deepEqual(afterBack,{...a,serial:a.serial+2})
        await mode('cancel')
        await prepare.press('Enter')
        await page.evaluate(()=>{window.batchProbe.release=undefined})
        await confirm.press('Enter')
        await one('batch-live').filter({hasText:/等待系统|Waiting for/}).waitFor({state:'attached'})
        await page.evaluate(()=>window.batchProbe.release())
        await one('batch-notice').filter({hasText:/已取消|Cancelled/}).waitFor()
        const refused=await settled()
        const denied=[...a.approvals,{serial:a.serial+3,pages:['team-8']}]
        assert.deepEqual(refused,{...a,serial:a.serial+3,approvals:denied})
        await shot('cancel-b')
        await mode('normal')
        await search.fill('team-8/')
        await row(8).locator('input').press('Space')
        await prepare.press('Enter')
        await one('batch-file').filter({hasText:'team-8/'}).waitFor()
        assert.deepEqual(await approvalState(),{...refused,serial:a.serial+4})
        await confirm.press('Enter')
        await one('batch-notice').filter({hasText:/已写入|written/}).waitFor()
        const b=await approvalState()
        assert.deepEqual(b,{writes:5,undo:['team-8'],a:'bound',b:'bound',serial:a.serial+4,
          approvals:[...denied,{serial:a.serial+4,pages:['team-8']}]})
        assert.equal(await one('batch-verification').locator('.preview-next code').innerText(),'app/pages/team-8/index.vue')
        evidence.approvalBoundary={escaped,afterEsc,afterBack,refused,b}
        await page.keyboard.press('Escape')
        assert.ok(await open.evaluate(el=>el===document.activeElement))
      }
      assert.deepEqual(errors,[])
      console.log('Binding UI PASS',JSON.stringify(evidence))
      if(folder)writeFileSync(join(folder,name+'.json'),JSON.stringify(evidence,null,2))
    }finally{await page.close()}
  }
  assert.deepEqual(faintHints,[],'Rendered placeholder contrast below 4.5:1: '+JSON.stringify(faintHints))
}
