import assert from 'node:assert/strict'
import {createHash, randomBytes} from 'node:crypto'
import {existsSync, realpathSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {build, createServer} from 'vite'
import {chromium} from 'playwright-core'
import {fixture, endpoint, states} from './preview.fixture.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const executablePath = [
  process.env.UI_MANAGER_BROWSER,
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(path => path && existsSync(path))

for (const routing of ['hash','history']) {
  test('opt-in real Vue pages: '+routing+' routing, five fixtures, selection and stale registration', async t => {
    const {config,root,bytes} = fixture(t,routing)
    const server = await createServer(config)
    let browser
    try {
      await server.listen()
      const origin = 'http://127.0.0.1:' + server.httpServer.address().port
      const url = origin + endpoint
      const read = async () => (await fetch(url,{redirect:'error'})).json()
      const first = await fetch(url,{redirect:'error'})
      const body = await first.text()
      const info = JSON.parse(body)
      assert.equal(first.status,200)
      assert.equal(first.headers.get('content-type'),'application/json')
      assert.equal(Number(first.headers.get('content-length')), Buffer.byteLength(body))
      assert.equal(first.headers.get('set-cookie'),null)
      assert.equal(first.headers.get('content-encoding'),null)
      assert.equal(info.version,1)
      assert.equal(info.routing,routing)
      assert.match(info.session,/^[0-9a-f]{32}$/)
      const path = realpathSync.native(root).replaceAll('\\','/').replace(/^[A-Z]:/, s => s.toLowerCase())
      assert.equal(info.projectHash,sha(path))
      assert.equal(info.briefHash,sha(bytes))
      assert.deepEqual(info.pages,[{id:'inbox',states},{id:'status',states:[]}])
      assert.equal(info.selection,null)
      assert(!body.includes('preview-'))
      const foreign = await fetch(url,{headers:{origin:'https://example.invalid'}})
      assert.equal(foreign.status,403)
      const ordinary = await (await fetch(origin+'/')).text()
      assert(!ordinary.includes(endpoint))
      browser=await chromium.launch({executablePath,headless:true})
      const page=await browser.newPage({serviceWorkers:'block'})
      const errors=[]
      page.setDefaultTimeout(5000)
      // The first document of each routing variant compiles the whole development module graph
      // on a cold checkout, so only that navigation gets a wider budget.
      const coldStart=30000
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*',route=>{
        if (new URL(route.request().url()).origin === origin) return route.continue()
        errors.push('Unexpected external request')
        return route.abort()
      })
      const open = (pageId,client,state,cold) => {
        const route = '/'+pageId
        const query = '?ui-preview-client='+client + (state?'&ui-preview='+state:'')
        const destination = origin + (routing==='hash' ? '/'+query+'#'+route : route+query)
        return page.goto(destination, cold ? {timeout:cold} : undefined)
      }
      const nextSelection = async (action,cold) => {
        const sent = page.waitForResponse(r=>r.url()===url && r.request().method()==='POST',
          cold ? {timeout:cold} : undefined)
        await action()
        assert.equal((await sent).status(),200)
        return (await read()).selection
      }
      let seq=0
      for (const state of states) {
        const client=randomBytes(16).toString('hex')
        const budget=seq===0?coldStart:undefined
        const ready=await nextSelection(()=>open('inbox',client,state,budget),budget)
        assert.deepEqual(ready,{client,pageId:'inbox',slot:null,seq:++seq})
        assert.equal(await page.getByRole('button').innerText(),state)
        const clicked=await nextSelection(()=>page.getByRole('button').click())
        assert.deepEqual(clicked,{client,pageId:'inbox',slot:'messages',seq:++seq})
      }
      const previousClient = (await read()).selection.client
      const client=randomBytes(16).toString('hex')
      const status=await nextSelection(()=>open('status',client))
      assert.deepEqual(status,{client,pageId:'status',slot:null,seq:++seq})
      assert.equal(await page.getByRole('button').innerText(),'ordinary')
      assert.equal(await page.title(),'probe:isolated')
      const payload={client,pageId:'status',slot:'details',session:info.session}
      const send=data=>page.evaluate(async ({path,data})=>(await fetch(path,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
      })).status,{path:endpoint,data})
      assert.equal(await send({...payload,slot:'messages'}),400)
      assert.equal(await send({...payload,command:'unexpected'}),400)
      assert.equal(await send({...payload,session:'0'.repeat(32)}),409)
      assert.equal(await send({...payload,client:previousClient}),409)
      assert.equal(await send({...payload,pageId:'inbox',slot:'messages'}),409)
      assert.deepEqual((await read()).selection,status)
      await open('status',randomBytes(16).toString('hex'),'stress')
      assert.equal(await page.getByRole('button').innerText(),'ordinary')
      // Hash fragments are invisible to HTTP; the observer must also verify the route before posting.
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.uiPreview),undefined)
      assert.notEqual((await read()).selection?.pageId,'inbox')
      if (routing === 'history') assert.equal(await page.locator('script[src*="preview-client"]').count(),0)
      else assert.equal((await read()).selection,null)
      assert.deepEqual(errors,[])
      writeFileSync(join(root,'.ui-manager.json'),bytes+'\n')
      assert.equal((await fetch(url)).status,409)
    } finally {
      await browser?.close()
      await server.close()
    }
  })
}

test('production emits no preview adapter, query switch or fixture bridge', async t => {
  const {config} = fixture(t,'history')
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV='production'
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV=previous
  })
  const result = await build({...config,mode:'production',build:{write:false}})
  for (const item of result.output) {
    const text = String(item.type === 'chunk' ? item.code : item.source)
    assert.doesNotMatch(text,/__ui-manager\/preview|ui-preview-client|ui-preview=|dataset\.uiPreview|ui-manager-project-preview/)
  }
})

test('non-fixture briefs cannot declare five-state previews', async t => {
  const {config} = fixture(t,'history','skeleton-only')
  await assert.rejects(createServer(config),/Unsupported preview fixture/)
})
