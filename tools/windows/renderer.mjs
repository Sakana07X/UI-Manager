// Render the exact production bytes without a Vite server or native bridge.
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,readFileSync} from 'node:fs'
import {extname,join} from 'node:path'
import {checkEmbeddedDesign,design,designInputs} from '../quality/knowledge.mjs'
import {chromium} from 'playwright-core'
import {confined,digest,put,root,run} from './inputs.mjs'

function verifiedCatalog(staged){
  const catalog=readFileSync(confined(staged.app,join(staged.app,design,'extended.json')))
  const inputs=designInputs()
  const approved=inputs.find(([path])=>path===design+'extended.json')
  assert(approved&&catalog.equals(approved[1]),'Staged design references differ from the reviewed catalog')
  for(const exe of ['ui-manager.exe','ui-manager-mcp.exe']){
    checkEmbeddedDesign(readFileSync(join(staged.app,exe)),inputs)
  }
  return catalog
}

async function verifyReferences(staged,page,origin){
  const catalog=verifiedCatalog(staged)
  const {sources,entries}=JSON.parse(catalog)
  await page.goto(origin+'/#/library')
  await page.locator('[data-hub-section=widgets]').click()
  await page.locator('[data-hub-section=widgets][aria-pressed=true]').waitFor()
  await page.locator('[data-library-panel=design]').click()
  const source=page.locator('[data-design-source]'),search=page.locator('[data-design-search]')
  await search.waitFor()
  assert.deepEqual(await source.locator('option').evaluateAll(rows=>rows.map(row=>row.value)),['',...sources.map(s=>s.id)])
  const verified=[]
  for(const record of sources){
    const entry=entries.find(item=>item.sourceId===record.id)
    assert(entry&&/^[\w-]+$/.test(entry.id))
    await source.selectOption(record.id)
    await search.fill(entry.id)
    await page.locator('[data-design-entry="'+entry.id+'"]').click()
    const detail=page.locator('[data-design-detail="'+entry.id+'"]')
    assert((await detail.locator('[data-design-source-key]').innerText()).includes(entry.sourceKey))
    assert((await detail.locator('footer').innerText()).includes(record.name))
    assert.equal((await detail.locator('[data-design-author]').innerText()).trim(),record.author)
    if(!await detail.locator('details').evaluate(el=>el.open))await detail.locator('summary').click()
    const license=detail.locator('[data-design-license]')
    await license.waitFor({state:'visible'})
    assert.equal(await license.innerText(),record.url+'/blob/'+record.ref+'/'+record.licensePath)
    assert.equal(await detail.locator('details code').first().innerText(),entry.url)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await detail.locator('button.back').click()
    verified.push(entry.id)
  }
  await source.selectOption('')
  for(const query of ['responsive-table','retired-card-qxz000']){
    await search.fill(query)
    await page.locator('[data-design-empty]').waitFor()
    assert.equal(await page.locator('[data-design-entry]').count(),0)
  }
  return {catalogSha256:digest(catalog),verified,retiredCardAbsent:true}
}

function verifyCompanions(staged){
  const project=join(staged.dir,'probe')
  mkdirSync(project)
  const command=(op,...args)=>JSON.parse(run(join(staged.app,'ui-manager.exe'),
    [op,...args,'--workspace-dir',project,'--json'],
    {cwd:staged.dir,env:{...staged.env,UI_MANAGER_HOME:join(staged.dir,'doctor-home')}}))
  assert.deepEqual((command('new','--target','vue3')).pages,['home'])
  assert.equal((command('build')).build,'ok')
  const report=command('doctor')
  assert.equal(report.kind,'doctor')
  assert.equal(report.clientDetection,'not-run')
  assert(Object.values(report.checks).every(v=>v===true))
  const handoff=command('connect','--client','cursor')
  assert.equal(handoff.persisted,false)
  const server=JSON.parse(handoff.snippet).mcpServers['ui-manager']
  assert.equal(server.command,join(staged.app,'ui-manager-mcp.exe'))
  assert.deepEqual(server.args,['--workspace-dir',project])
  put(staged.dir,'doctor.json',JSON.stringify({kind:report.kind,checks:report.checks},null,2)+'\n')
}

function rendererFiles(staged){
  const files=JSON.parse(readFileSync(join(staged.dir,'frontend.json')))
  const dist=join(root,'apps/desktop/dist')
  const data=new Map(Object.entries(files).map(([name,sha])=>{
    const bytes=readFileSync(confined(dist,join(dist,name)))
    assert.equal(digest(bytes),sha)
    if(name.endsWith('.js')){
      assert(!/(?:^|\/)demo-[^/]+\.js$/.test(name),'Demo chunk in product build')
      for(const marker of ['orders-demo','readonly-demo','客户端演练','接入样本','Read-only demo','__ui-manager/orders']){
        assert(!bytes.includes(marker),'Fixture text in production JavaScript: '+marker)
      }
    }
    return ['/'+name,bytes]
  }))
  for(const marker of ['project_cli','data-load-cli','project_mcp','data-load-mcp']){
    assert([...data].some(([file,bytes])=>file.endsWith('.js')&&bytes.includes(marker)),
      'Missing on-demand project handoff: '+marker)
  }
  return data
}

async function verifyFirstRun(page,origin,data){
  await page.goto(origin+'/#/connect')
  await page.locator('[data-project-state="empty"]').waitFor()
  assert(await page.locator('[data-choose-project]').first().isDisabled())
  const brand=await page.locator('.workspace-bar .brand-mark img').evaluate(async image=>{
    await image.decode()
    return [image.naturalWidth,image.naturalHeight,image.currentSrc,document.querySelector('link[rel="icon"]')?.href]
  })
  assert.deepEqual(brand.slice(0,2),[256,256])
  assert.equal(brand[2],brand[3])
  assert.equal(digest(data.get(new URL(brand[2]).pathname)),digest(readFileSync(join(root,'apps/desktop/src/assets/ui-manager-logo.png'))))
  assert.equal(await page.evaluate(()=>Boolean(window.__TAURI__)),false)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
}

export async function verifyRenderer(staged){
  verifyCompanions(staged)
  const data=rendererFiles(staged)
  const executablePath=[
    process.env.UI_MANAGER_BROWSER,
    join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
    join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),
  ].find(name=>name&&existsSync(name))
  const previous=[process.env.TEMP,process.env.TMP]
  process.env.TEMP=process.env.TMP=staged.dir
  const browser=await chromium.launch({headless:true,executablePath})
  try {
    const origin='http://127.0.0.1:4173'
    const page=await browser.newPage({viewport:{width:375,height:812}})
    page.setDefaultTimeout(15000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png'}
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin!==origin)return route.abort()
      const file=url.pathname==='/'?'/index.html':url.pathname
      if(route.request().method()!=='GET'||!data.has(file)){
        return route.fulfill({status:404,contentType:'text/html',body:'<!doctype html>'})
      }
      return route.fulfill({contentType:mime[extname(file)]??'application/octet-stream',body:data.get(file)})
    })
    await verifyFirstRun(page,origin,data)
    const references=await verifyReferences(staged,page,origin)
    assert.deepEqual(errors,[])
    put(staged.dir,'renderer-test.json',JSON.stringify({
      mode:'no-bridge',route:'#/connect',width:375,viewportOverflow:false,emptyProject:true,
      references,pageErrors:0,brand:'256x256',frontendSha256:digest(readFileSync(join(staged.dir,'frontend.json'))),
    },null,2)+'\n')
    console.log('Production first run: 375px, no selected workspace, no bridge, all reviewed sources and their citations')
  } finally {
    await browser.close()
    ;[process.env.TEMP,process.env.TMP]=previous
  }
}
