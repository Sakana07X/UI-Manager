// Run from the source checkout, with the debug CLI built and a local browser.
// No npx, install, real project server, Playwright API, or shared browser profile.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,realpathSync,lstatSync,mkdtempSync} from 'node:fs'
import {createServer} from 'node:http'
import {join,dirname,resolve} from 'node:path'
import {promisify} from 'node:util'
import {build} from 'vite'
import {root,fixture} from './workbench.fixture.mjs'

const run=promisify(execFile)
const path=join(root,'node_modules/playwright-core/cli.js')
const ui=join(root,'target/debug/ui-manager'+(process.platform==='win32'?'.exe':''))
assert.ok(existsSync(path) && existsSync(ui),'Local CLIs required. Nothing will be installed.')
const browsers=[
  ['chrome',join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe')],
  ['msedge',join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe')],
  ['chrome','/opt/google/chrome/chrome'],
  ['chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
]
const channel=browsers.find(([,file])=>existsSync(file) &&
  (!process.env.UI_MANAGER_BROWSER || resolve(file)===resolve(process.env.UI_MANAGER_BROWSER)))?.[0]
assert.ok(channel,'Local Chrome or Edge required. No download fallback.')
const base=join(root,'target','polish')
for(const dir of [dirname(base),base]){
  if(!existsSync(dir))mkdirSync(dir)
  assert.ok(lstatSync(dir).isDirectory() && !lstatSync(dir).isSymbolicLink())
}
const out=mkdtempSync(join(base,'browser-cli-'))
assert.equal(dirname(realpathSync(out)),realpathSync(base))
let clean,server,opened=false
const isolated=fixture({after(fn){clean=fn}})
const original=isolated.digest()
const cwd=join(dirname(isolated.workspace),'browser')
const profile=join(cwd,'.playwright')
mkdirSync(profile,{recursive:true})
const session='uim-'+randomBytes(6).toString('hex')
const log=[]
const env={...process.env,UI_MANAGER_HOME:isolated.home,PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD:'1',
  PWTEST_DAEMON_SESSION_DIR:join(cwd,'daemon'),PWTEST_CLI_CHANNEL_SCAN_DISABLED_FOR_TEST:'1'}
const options={cwd,env,windowsHide:true,timeout:30000,maxBuffer:2**20,encoding:'utf8'}
async function manager(...args){
  const {stdout}=await run(ui,[...args,'--json','--workspace-dir',isolated.workspace],options)
  return JSON.parse(stdout)
}
async function cli(command,...args){
  const {stdout}=await run(process.execPath,[path,'cli','-s='+session,command,...args,'--json'],options)
  const value=JSON.parse(stdout)
  assert.ok(!value.isError && !value.result?.isError,command+': '+(value.error??value.result?.error??'failed'))
  log.push(command)
  return value
}
async function capture(name,width,height){
  await cli('snapshot','--boxes','--filename='+name+'.md')
  const text=readFileSync(join(cwd,name+'.md'),'utf8')
  assert.match(text,/设计库|Design library/)
  assert.doesNotMatch(text,/组件画廊|Component gallery/)
  assert.match(text,/\[box=/)
  await cli('screenshot','--filename='+name+'.png')
  const png=readFileSync(join(cwd,name+'.png'))
  assert.equal(png.readUInt32BE(0),0x89504e47)
  assert.equal(png.readUInt32BE(16),width)
  assert.equal(png.readUInt32BE(20),height)
  assert.ok(png.length>4000)
  writeFileSync(join(out,name+'.md'),text,{flag:'wx'})
  writeFileSync(join(out,name+'.png'),png,{flag:'wx'})
  return {name,width,height,sha256:createHash('sha256').update(png).digest('hex')}
}
async function evaluate(expression){
  const value=await cli('eval','() => '+expression)
  return typeof value.result==='string'?JSON.parse(value.result):value.result
}
async function measure(width,overflow){
  const data=await evaluate('[innerWidth,document.documentElement.scrollWidth>innerWidth+1,location.hash,!!document.querySelector("iframe,[data-example]")]')
  assert.deepEqual(data,[width,overflow,'#/library',false])
}
try{
  const version=(await run(process.execPath,[path,'cli','--version'],options)).stdout.trim()
  assert.match(version,/^Version \d+\.\d+\.\d+/)
  assert.match((await cli('--help','open')).help,/playwright-cli open/)
  const context=await manager('context','--page','library')
  assert.equal(context.page,'library')
  assert.ok(context.task)
  const output=await build({configFile:join(root,'apps/desktop/vite.config.mjs'),build:{write:false},logLevel:'error'})
  const assets=new Map(output.output.map(file=>['/'+file.fileName,file.type==='chunk'?file.code:file.source]))
  assert.ok(![...assets.keys()].some(path=>path.includes('gallery/')))
  const html=String(assets.get('/index.html'))
  assert.ok(html.includes('id="app"'))
  const catalog=JSON.parse(readFileSync(join(root,'packages/design-knowledge/extended.json'),'utf8'))
  const expected=catalog.entries.find(e=>e.id==='uupm-scenario-7')
  assert.ok(expected?.palette)
  let forced=true
  const route='/'+randomBytes(12).toString('hex')+'/'
  const types={js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png',html:'text/html'}
  server=createServer((req,res)=>{
    const key=req.url===route?'/index.html':req.url
    const data=assets.get(key)
    if(req.method!=='GET'||!data||req.headers.host!=='127.0.0.1:'+server.address().port||req.url==='/index.html'){
      res.writeHead(404).end();return
    }
    res.writeHead(200,{'Content-Type':types[key.split('.').at(-1)]??'application/octet-stream',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-src 'none'; base-uri 'none'; form-action 'none'",
      'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})
    res.end(forced&&req.url===route?html.replace('</head>','<style>html{min-width:620px!important}</style></head>'):data)
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  const url='http://127.0.0.1:'+server.address().port+route+'#/gallery'
  const evidence=[]
  opened=true
  await cli('open',url,'--browser='+channel,'--idle-timeout=60000')
  await cli('resize','375','667')
  await measure(375,true)
  evidence.push(await capture('negative-control',375,667))
  forced=false
  await cli('reload')
  await measure(375,false)
  await cli('click','[data-library-panel=design]')
  await cli('fill','[data-design-search]',expected.id)
  await cli('press','Enter')
  const detail=async (width,language,theme)=>{
    await measure(width,false)
    const proof=await evaluate('(()=>{const d=document.querySelector("[data-design-detail]");return [document.documentElement.lang,document.documentElement.dataset.theme,d?.dataset.designDetail,d?.querySelector("h2")?.textContent,d?.querySelector(".guidance p")?.textContent,d?.querySelector("[data-design-source-key]")?.textContent,d?.querySelector(".swatches code")?.textContent,!!d?.getClientRects().length]})()')
    assert.deepEqual(proof,[language==='zh'?'zh-CN':'en',theme,expected.id,expected.title[language],
      expected.recommendation[language],expected.sourceCategory+' · '+expected.sourceKey,expected.palette.values.primary,true])
  }
  if((await evaluate('[document.documentElement.dataset.theme]'))[0]!=='light')await cli('click','[data-appearance-toggle]')
  await detail(375,'zh','light')
  evidence.push(await capture('library-zh-light-375',375,667))
  await cli('press','Escape')
  assert.deepEqual(await evaluate('[document.activeElement.dataset.designEntry]'),[expected.id])
  await cli('fill','[data-design-search]','no-real-entry-00000')
  assert.deepEqual(await evaluate('[!!document.querySelector("[data-design-empty]"),!!document.querySelector("[data-design-detail]")]'),[true,false])
  await cli('fill','[data-design-search]','')
  await cli('select','[data-design-source]','ui-ux-pro-max')
  await cli('select','[data-design-category]','ui-ux-pro-max:scenario')
  await cli('click','[data-design-entry="'+expected.id+'"]')
  await cli('click','.settings-open')
  await cli('click','text=English')
  await cli('click','#primary-rail a[href$="/library"]')
  await cli('click','[data-appearance-toggle]')
  for(const [width,height] of [[375,667],[768,900],[1280,720]]){
    await cli('resize',String(width),String(height))
    await detail(width,'en','dark')
    evidence.push(await capture('library-en-dark-'+width,width,height))
  }
  await cli('click','[data-design-detail] summary')
  await cli('press','End')
  assert.deepEqual(await evaluate(`(()=>{
    const d=document.querySelector('[data-design-detail]')
    return [d.querySelector('details').open,d.textContent.includes(${JSON.stringify(expected.url)}),
      getComputedStyle(d).overflowY,d.scrollTop,document.scrollingElement.scrollTop>0]
  })()`),[true,true,'visible',0,true])
  await cli('click','[data-design-entry="uupm-scenario-30"]')
  assert.deepEqual(await evaluate(`(()=>{
    const d=document.querySelector('[data-design-detail]')
    const h=document.querySelector('#reference-title').getBoundingClientRect()
    const bar=document.querySelector('.workspace-bar').getBoundingClientRect()
    return [d.dataset.designDetail,d.querySelector('details').open,h.top>=bar.bottom,h.bottom<innerHeight]
  })()`),['uupm-scenario-30',false,true,true])
  await cli('press','Escape')
  assert.deepEqual(await evaluate('[document.activeElement.dataset.designEntry]'),['uupm-scenario-30'])
  await cli('fill','[data-design-search]','')
  await cli('select','[data-design-source]','')
  const enhanced=await evaluate("CSS.supports('appearance:base-select') && CSS.supports('selector(select::picker(select))') && matchMedia('(forced-colors:none) and (pointer:fine)').matches")
  for(const key of ['source','category']){
    const selector='[data-design-'+key+']'
    assert.equal(await evaluate("getComputedStyle(document.querySelector('"+selector+"')).appearance"),enhanced?'base-select':'auto')
    if(!enhanced)continue
    await cli('click',selector)
    assert.deepEqual(await evaluate(`(()=>{
      const s=document.querySelector('${selector}')
      const css=getComputedStyle(s,'::picker(select)')
      const group=s.querySelector('optgroup')
      return [s.matches(':open'),css.appearance,getComputedStyle(group).overflowY==='auto',group.scrollHeight>group.clientHeight && group.clientHeight<innerHeight]
    })()`),[true,'base-select',true,true])
    evidence.push(await capture('picker-'+key,1280,720))
    await cli('press','End')
    assert.ok(await evaluate("document.querySelector('"+selector+" optgroup').scrollTop>0"))
    await cli('press','Home')
    await cli('press','Escape')
    assert.deepEqual(await evaluate(`[document.activeElement.matches('${selector}'),document.activeElement.value]`),[true,''])
    await cli('press','Alt+ArrowDown')
    await cli('press','ArrowDown')
    await cli('press','Enter')
    assert.deepEqual(await evaluate(`[document.activeElement.matches('${selector}'),document.activeElement.selectedIndex]`),[true,1])
    await cli('select',selector,'')
  }
  const guide=catalog.entries.find(e=>e.id==='mwg-skeleton')
  await cli('select','[data-design-source]',guide.sourceId)
  await cli('fill','[data-design-search]',guide.id)
  await cli('press','Enter')
  assert.deepEqual(await evaluate('[document.querySelector("[data-design-detail]")?.dataset.designDetail]'),[guide.id])
  const byId=id=>catalog.entries.find(entry=>entry.id===id)
  const layout=byId('uupm-layout-6'),motion=byId('uupm-motion-4')
  const dashboard=catalog.entries.find(row=>row.geometry?.length)
  const glisse=catalog.entries.find(row=>row.sourceId==='glisse')
  const independent=catalog.entries.find(row=>row.sourceId!==layout.sourceId && row.appliesTo?.length===0)
  assert.ok(dashboard && glisse && independent)
  await cli('resize','375','667')
  await cli('click','.back')
  for(const reference of [layout,motion,dashboard,glisse,independent]){
    const source=catalog.sources.find(item=>item.id===reference.sourceId)
    await cli('select','[data-design-source]',source.id)
    await cli('fill','[data-design-search]',reference.id)
    await cli('click','[data-design-entry="'+reference.id+'"]')
    await measure(375,false)
    const details=await evaluate(`(()=>{
      const d=document.querySelector('[data-design-detail]')
      return [
        d.dataset.designDetail,d.querySelector('[data-design-author]').textContent,
        d.querySelector('[data-design-license]').textContent,
        [...d.querySelectorAll('[data-design-structure] li b')].map(e=>e.textContent),
        [...d.querySelectorAll('[data-design-timing] dd')].map(e=>e.textContent),
        [...d.querySelectorAll('[data-grid] li')].map(e=>[e.style.gridColumn,e.style.gridRow]),
        !!d.querySelector('[data-reference-only]'),!!d.querySelector('[data-design-related]')
      ]
    })()`)
    assert.deepEqual(details,[reference.id,source.author,source.url+'/blob/'+source.ref+'/'+source.licensePath,
      reference.sections?.map(v=>v.en)??[],reference.timing?[reference.timing.trigger,reference.timing.duration,reference.timing.easing]:[],
      reference.geometry?.map(box=>['span '+box.cols,'span '+box.rows])??[],!reference.appliesTo.length,!!reference.appliesTo.length])
    evidence.push(await capture('reference-'+reference.id,375,667))
    if(reference===dashboard){
      await cli('click','[data-design-related="'+expected.id+'"]')
      await detail(375,'en','dark')
    }
    await cli('click','.back')
  }
  await cli('click','[data-library-private]')
  assert.deepEqual(await evaluate('[location.hash,!!document.querySelector("[data-private-assets]")]'),['#/sources',true])
  const close=await cli('close')
  assert.equal(close.status,'closed')
  opened=false
  const report=await manager('check','--page','library','--task',context.task)
  assert.equal(report.status,'pass')
  assert.equal(report.scope,'library')
  assert.deepEqual(isolated.digest(),original)
  const summary={cli:'playwright-core/cli.js cli',version,channel,scope:report.scope,status:report.status,
    target:'isolated desktop library',checks:'negative overflow, redirect, bilingual source identity, filters, keyboard, native pickers, document scroll, source disclosure reset, theme, order, timing, geometry, attribution, coverage, private entry',
    htmlSha256:createHash('sha256').update(html).digest('hex'),commands:log,evidence}
  writeFileSync(join(out,'result.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
  console.log('PASS',summary.cli,version,channel,log.length,'commands; real ui-manager context + page check; evidence',out)
}finally{
  if(opened)await cli('close').catch(()=>{})
  if(server)await new Promise(resolve=>server.close(resolve))
  clean()
}
