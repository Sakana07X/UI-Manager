// Run only against a trusted local build, never an installed client or a real user project.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, rmSync, writeFileSync} from 'node:fs'
import {basename, dirname, join, resolve} from 'node:path'
import {confined, root, target} from '../../tools/windows/inputs.mjs'

assert.equal(process.platform, 'win32')
assert(process.argv.length <= 3, 'Expected optional APP_DIR')
const app = confined(root, resolve(root, process.argv[2] ?? 'target/packages/phase4/portable'))
confined(target, app)
assert(['app', 'portable'].includes(basename(app)), 'Use a prepared app or portable folder')
const desktop = basename(app) === 'app'
function file(name) {
  const path = confined(app, join(app, name))
  assert(existsSync(path) && lstatSync(path).isFile(), 'Missing from package: ' + name)
  return path
}
const cli = file('ui-manager.exe')
const mcp = file('ui-manager-mcp.exe')
file('packages/target-vue3/package.json')
file('registry/core/shared/runtime/engine.json')
file('packages/design-knowledge/extended.json')
file('packages/design-knowledge/extensions/pixelfx/UPSTREAM-NOTICE.txt')
for(const name of ['catalog.json','evidence.json','extended-evidence.json','extensions/pixelfx/manifest.json']){
  assert(!existsSync(join(app,'packages/design-knowledge',name)),name)
}
if (desktop) {
  file('bin/node.exe')
  file('node_modules/@ui-manager/target-vue3/dist/cli.js')
}

const tmp = mkdtempSync(join(target, 'packaged-stdio-'))
// The test owns its fixture. No demo workspace is required inside a desktop payload.
const project = join(tmp, 'starter')
const other = join(tmp, 'other')
const pageId = 'home'
const env = { UI_MANAGER_HOME: join(tmp, 'home'), TEMP: tmp, TMP: tmp,
  SystemRoot: process.env.SystemRoot, PATH: join(process.env.SystemRoot, 'System32') }
const run = (exe, args, input) => {
  const r = spawnSync(exe, args, {cwd: tmp, env, input, encoding: 'utf8', timeout: 60000, windowsHide: true})
  assert.ifError(r.error)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  return r.stdout
}

function session(calls) {
  const version = '2025-11-25'
  const messages = [
    {id: 1, method: 'initialize', params: {protocolVersion: version, capabilities: {},
      clientInfo: {name: 'local-check', version: '1'}}},
    {method: 'notifications/initialized'},
    {id: 2, method: 'tools/list'},
    ...calls.map(([name, args], i) => ({id: 3+i, method: 'tools/call',
      params: {name, arguments: {workspaceDir: project, pageId, ...args}}})),
  ]
  const input = messages.map(m => JSON.stringify({jsonrpc:'2.0', ...m})).join('\n')+'\n'
  const output = run(mcp, ['--workspace-dir', project], input)
  const rows = output.trimEnd().split(/\r?\n/).map(line => JSON.parse(line))
  assert.equal(rows.length, 2 + calls.length)
  rows.forEach((row,i) => { assert.equal(row.jsonrpc,'2.0'); assert.equal(row.id, i+1) })
  assert.equal(rows[0].result.protocolVersion, version)
  const tools = rows[1].result.tools.map(t => t.name)
  for (const name of ['context','check','compose','build','motion_get','icon_search','review_pull','review_resolve']) {
    assert(tools.includes(name), 'Missing tool: '+name)
  }
  return rows.slice(2)
}
function payload(reply, failure = false) {
  assert.equal(reply.result?.isError, failure, JSON.stringify(reply.error ?? reply.result?.structuredContent))
  return reply.result.structuredContent
}

try {
  mkdirSync(project)
  mkdirSync(other)
  const targetType=desktop?'vue3':'html'
  run(cli,['new','--target',targetType,'--workspace-dir',project,'--json'])
  run(cli,['build','--workspace-dir',project,'--json'])
  copyFileSync(join(project,'.ui-manager.json'), join(other,'.ui-manager.json'))
  const args = ['context','--workspace-dir',project,'--page',pageId,'--json']
  const reference = JSON.parse(run(cli, args))
  assert(reference.complete && reference.rows.length && reference.page === pageId)
  const [denied, ctx, detail, composition] = session([
    ['context', {workspaceDir: other}], ['context'], ['context',{assetId:'uupm-ux-1'}], ['compose']
  ])
  assert.equal(denied.error.code,-32602)
  assert.equal(denied.error.message,'Workspace not registered')
  const current = payload(ctx)
  for (const key of ['page','view','rows','rev','theme']) assert.deepEqual(current[key], reference[key], key)
  assert.equal(payload(detail).id, 'uupm-ux-1')
  assert.equal(payload(detail).source,'ui-ux-pro-max')
  const asset='ui-moments-press-opacity'
  const referenceDetail=JSON.parse(run(cli,[...args,'--asset',asset]))
  const extendedDetail=payload(session([['context',{assetId:asset}]])[0])
  assert.equal(referenceDetail.id,asset)
  assert.equal(referenceDetail.source,'ui-moments')
  assert.match(referenceDetail.sourceKey,/interaction\.css#L9-L33/)
  assert.match(referenceDetail.url,/\/blob\/[a-f0-9]{40}\/gallery\/originals\/interaction\.css#L9-L33$/)
  for(const key of ['id','source','sourceKey','url','recommendation'])assert.deepEqual(extendedDetail[key],referenceDetail[key])
  assert.equal(payload(composition).preview,true)
  console.log('PASS: packaged CLI/stdio parity, initialization, tool list, workspace denial, page and asset discovery, compose.')
  if (desktop) {
    const view = join(project,'src/views/HomeView.vue')
    const original = readFileSync(view,'utf8')
    assert(original.includes('#content'))
    writeFileSync(view, original.replace('#content','#unbound'))
    const issue = payload(session([['check']])[0],true)
    assert.match(JSON.stringify(issue),/BINDING/)
    assert.match(JSON.stringify(issue),/content/)
    writeFileSync(view, original)
    const fixed = payload(session([['check']])[0])
    assert.equal(fixed.exitCode,0)
    assert.equal(fixed.scope,pageId)
    assert.deepEqual(fixed.skipped,[])
    console.log('PASS: packaged Node and compiler detected the missing slot and accepted the repaired sample.')
  } else {
    console.log('Portable tools only. Run with a desktop app folder to test its bundled Vue runtime.')
  }
} finally {
  assert.equal(dirname(realpathSync(tmp)), realpathSync(target))
  assert(/^packaged-stdio-[A-Za-z0-9]{6}$/.test(basename(tmp)))
  rmSync(tmp,{recursive:true,maxRetries:3})
}
