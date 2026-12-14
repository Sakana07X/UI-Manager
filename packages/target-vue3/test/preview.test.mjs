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

// The first document of each routing variant compiles the whole development module graph on a
// cold checkout, so only that navigation leaves the steady state page timeout.
const coldStart = 30000
const timeout = cold => cold ? {timeout:coldStart} : undefined

function destination(session, pageId, client, state) {
  const route = '/'+pageId
  const query = '?ui-preview-client='+client + (state?'&ui-preview='+state:'')
  return session.origin + (session.routing==='hash' ? '/'+query+'#'+route : route+query)
}

function openPage(session, pageId, client, state, cold) {
  return session.page.goto(destination(session,pageId,client,state),timeout(cold))
}

async function nextSelection(session, action, cold) {
  const sent = session.page.waitForResponse(r=>r.url()===session.url && r.request().method()==='POST',
    timeout(cold))
  await action()
  assert.equal((await sent).status(),200)
  return (await session.read()).selection
}

async function assertRegistration(session) {
  const first = await fetch(session.url,{redirect:'error'})
  const body = await first.text()
  const info = JSON.parse(body)
  assert.equal(first.status,200)
  assert.equal(first.headers.get('content-type'),'application/json')
  assert.equal(Number(first.headers.get('content-length')), Buffer.byteLength(body))
  assert.equal(first.headers.get('set-cookie'),null)
  assert.equal(first.headers.get('content-encoding'),null)
  assert.equal(info.version,1)
  assert.equal(info.routing,session.routing)
  assert.match(info.session,/^[0-9a-f]{32}$/)
  const path = realpathSync.native(session.root).replaceAll('\\','/').replace(/^[A-Z]:/, s => s.toLowerCase())
  assert.equal(info.projectHash,sha(path))
  assert.equal(info.briefHash,sha(session.bytes))
  assert.deepEqual(info.pages,[{id:'inbox',states},{id:'status',states:[]}])
  assert.equal(info.selection,null)
  assert(!body.includes('preview-'))
  const foreign = await fetch(session.url,{headers:{origin:'https://example.invalid'}})
  assert.equal(foreign.status,403)
  const ordinary = await (await fetch(session.origin+'/')).text()
  assert(!ordinary.includes(endpoint))
  return info
}

async function attachPage(session) {
  session.browser = await chromium.launch({executablePath,headless:true})
  session.page = await session.browser.newPage({serviceWorkers:'block'})
  session.page.setDefaultTimeout(5000)
  session.page.on('pageerror',e=>session.errors.push(e.message))
  await session.page.route('**/*',route=>{
    if (new URL(route.request().url()).origin === session.origin) return route.continue()
    session.errors.push('Unexpected external request')
    return route.abort()
  })
}

async function selectStates(session) {
  let seq=0
  for (const state of states) {
    const client=randomBytes(16).toString('hex')
    const cold=seq===0
    const ready=await nextSelection(session,()=>openPage(session,'inbox',client,state,cold),cold)
    assert.deepEqual(ready,{client,pageId:'inbox',slot:null,seq:++seq})
    assert.equal(await session.page.getByRole('button').innerText(),state)
    const clicked=await nextSelection(session,()=>session.page.getByRole('button').click())
    assert.deepEqual(clicked,{client,pageId:'inbox',slot:'messages',seq:++seq})
  }
  return seq
}

async function selectStatus(session, seq) {
  const previousClient=(await session.read()).selection.client
  const client=randomBytes(16).toString('hex')
  const status=await nextSelection(session,()=>openPage(session,'status',client))
  assert.deepEqual(status,{client,pageId:'status',slot:null,seq:++seq})
  assert.equal(await session.page.getByRole('button').innerText(),'ordinary')
  assert.equal(await session.page.title(),'probe:isolated')
  return {client,previousClient,status}
}

function postSelection(session, data) {
  return session.page.evaluate(async ({path,data})=>(await fetch(path,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
  })).status,{path:endpoint,data})
}

async function assertRejections(session, payload, previousClient, status) {
  assert.equal(await postSelection(session,{...payload,slot:'messages'}),400)
  assert.equal(await postSelection(session,{...payload,command:'unexpected'}),400)
  assert.equal(await postSelection(session,{...payload,session:'0'.repeat(32)}),409)
  assert.equal(await postSelection(session,{...payload,client:previousClient}),409)
  assert.equal(await postSelection(session,{...payload,pageId:'inbox',slot:'messages'}),409)
  assert.deepEqual((await session.read()).selection,status)
}

async function assertObserverGuard(session, routing) {
  await openPage(session,'status',randomBytes(16).toString('hex'),'stress')
  assert.equal(await session.page.getByRole('button').innerText(),'ordinary')
  // Hash fragments are invisible to HTTP; the observer must also verify the route before posting.
  assert.equal(await session.page.evaluate(()=>document.documentElement.dataset.uiPreview),undefined)
  assert.notEqual((await session.read()).selection?.pageId,'inbox')
  if (routing === 'history') assert.equal(await session.page.locator('script[src*="preview-client"]').count(),0)
  else assert.equal((await session.read()).selection,null)
}

for (const routing of ['hash','history']) {
  test('opt-in real Vue pages: '+routing+' routing, five fixtures, selection and stale registration', async t => {
    const {config,root,bytes} = fixture(t,routing)
    const server = await createServer(config)
    const session = {routing, root, bytes, errors:[]}
    try {
      await server.listen()
      session.origin = 'http://127.0.0.1:' + server.httpServer.address().port
      session.url = session.origin + endpoint
      session.read = async () => (await fetch(session.url,{redirect:'error'})).json()
      session.info = await assertRegistration(session)
      await attachPage(session)
      const seq = await selectStates(session)
      const phase = await selectStatus(session, seq)
      const payload={client:phase.client,pageId:'status',slot:'details',session:session.info.session}
      await assertRejections(session,payload,phase.previousClient,phase.status)
      await assertObserverGuard(session,routing)
      assert.deepEqual(session.errors,[])
      writeFileSync(join(root,'.ui-manager.json'),bytes+'\n')
      assert.equal((await fetch(session.url)).status,409)
    } finally {
      await session.browser?.close()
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
