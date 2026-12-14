import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import test from 'node:test'
import {clients, createLab, fixture} from '../../tools/adapters/lab.mjs'

const root = resolve(import.meta.dirname,'../..')
const app = join(root,'apps/desktop')
const cli = join(root,'target/debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')

test('ten client groups, with independent Cline and Roo configurations', () => {
  assert.equal(new Set(clients.map(item => item.group)).size,10)
  assert.equal(clients.length,11)
  const [a,b] = clients.filter(item => item.group === 'cline-roo')
  assert.notEqual(a.paths[0],b.paths[0])
  assert.notEqual(a.rules,b.rules)
  assert.throws(() => createLab('unknown'))
})

for (const {id, paths, rules, format} of clients) {
  test(id + ': scoped preview, repeatable merge, refresh, disconnect and backups', () => {
    for (const [index, path] of paths.entries()) {
      const original = {...fixture(id,index), 'extra.txt':'untouched'}
      const lab = createLab(id,original)
      const preview = lab.preview('connect')
      assert.equal(preview.path,path)
      assert.equal(preview.mode,'fixture')
      assert.equal(preview.changed,true)
      assert.deepEqual(lab.snapshot().files,original)
      assert.equal(lab.apply('connect'),true)
      assert.equal(lab.preview('connect').changed,false)
      const first = lab.snapshot()
      assert.match(first.files[rules],/<!-- ui-manager:start -->/)
      assert.match(first.files[path],/ui-manager-mcp/)
      if (format === 'json') {
        const obj = JSON.parse(first.files[path])
        const entry = (obj.servers ?? obj.mcp ?? obj.mcpServers)['ui-manager']
        assert.deepEqual(entry.command,id === 'opencode' ? ['ui-manager-mcp'] : 'ui-manager-mcp')
      }
      assert.equal(lab.apply('refresh'),true)
      assert.deepEqual(lab.snapshot(),first)
      const edit = value => format === 'json' ? value.replace('"system"','"dark"')
        : value + (format === 'toml' ? '# new setting\n' : 'preference: dark\n')
      lab.update({[path]:edit(first.files[path]),[rules]:first.files[rules] + 'New note\n'})
      assert.equal(lab.apply('disconnect'),false)
      assert.deepEqual(lab.snapshot().files,{...original,[path]:edit(original[path]),[rules]:original[rules] + 'New note\n'})
      for (let i = 0; i < 4; i++) {
        lab.apply('connect')
        lab.apply('disconnect')
      }
      assert.equal(lab.snapshot().backups.rolling.length,5)
      assert.deepEqual(lab.snapshot().backups.initial,original)
      if (paths.length > 1) assert.throws(() => createLab(id,{...fixture(id),...fixture(id,1)}))
    }
  })
  test(id + ': stop at manual merge for malformed or locally edited content', () => {
    const [path] = paths
    const invalid = createLab(id,{...fixture(id),[path]:'!not supported'})
    assert.equal(invalid.preview('connect').mode,'manual')
    assert.throws(() => invalid.apply('connect'))
    assert.equal(invalid.snapshot().backups.initial,null)
    const lab = createLab(id)
    lab.apply('connect')
    const changed = lab.snapshot().files[path].replace('ui-manager-mcp','custom')
    lab.update({[path]:changed})
    assert.equal(lab.preview('disconnect').mode,'manual')
    assert.throws(() => lab.apply('disconnect'))
    assert.equal(lab.snapshot().files[path],changed)
  })
}

function run(dir, ...args) {
  const result = spawnSync(cli,[...args,'--workspace-dir',dir,'--json'],{
    cwd:root, encoding:'utf8', windowsHide:true, timeout:60000,
    env:{...process.env, UI_MANAGER_HOME:join(dir,'test-data')},
  })
  assert.ifError(result.error)
  assert.equal(result.status,0,result.stderr)
  return JSON.parse(result.stdout)
}

test('CLI doctor: no installed or handshake claims and no path disclosure', () => {
  const data = run(app,'doctor')
  assert.equal(data.kind,'doctor')
  assert.equal(data.checks.project,true)
  assert.equal(data.checks.cli,true)
  assert.equal(data.checks.layout,true)
  assert.equal(data.adapters.length,11)
  for (const client of data.adapters) {
    assert.equal('fixture' in client,false)
    for (const field of ['installed','configured','callable','hooks','handshake']) assert.equal(client[field],null)
  }
  assert.ok(!JSON.stringify(data).includes(JSON.stringify(root).slice(1,-1)))
  assert.equal(existsSync(join(app,'test-data')),false)
  for (const args of [['connect'],['connect','--refresh'],['disconnect']]) {
    const result = run(app,...args,'--client','dsh')
    assert.equal(result.persisted,false)
    assert.equal(result.mode,'manual')
    assert.equal(result.handshake,null)
    if(args[0]==='disconnect')assert.equal(result.removeServer,'ui-manager')
    else {
      assert.match(result.snippet,/ui-manager-mcp/)
      assert(result.snippet.includes(JSON.stringify(app)))
      assert(result.snippet.includes('--workspace-dir'))
    }
  }
})

test('real CLI: layout-only reorder preserves view; an unbound page fails the check', t => {
  const dir = mkdtempSync(join(root,'target/connect-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  for (const path of ['.ui-manager.json','.ui-manager/lock.json','.ui-manager/generated.json','src','tsconfig.json','index.html']) {
    cpSync(join(app,path),join(dir,path),{recursive:true})
  }
  const view = join(dir,'src/views/ConnectView.vue')
  const layout = join(dir,'src/ui-gen/connect.layout.vue')
  const brief = join(dir,'.ui-manager.json')
  const previous = readFileSync(view,'utf8')
  const before = readFileSync(layout,'utf8')
  const source = JSON.parse(readFileSync(brief,'utf8'))
  source.pages[0].regions.main.reverse()
  writeFileSync(brief,JSON.stringify(source))
  const {task} = run(dir,'context','--page','connect')
  const build = run(dir,'build','--task',task)
  assert.deepEqual(build.changed,['src/ui-gen/connect.layout.vue'])
  const after = readFileSync(layout,'utf8')
  assert.notEqual(before,after)
  assert.ok(after.indexOf('data-slot="clients"') < after.indexOf('data-slot="diagnostics"'))
  assert.equal(readFileSync(view,'utf8'),previous)
  const result = run(dir,'check','--all','--task',task)
  t.diagnostic('CLI check: ' + JSON.stringify(result).slice(0,450))
  source.pages.push({...source.pages[0],id:'missing',route:'/missing',view:'src/views/MissingView.vue'})
  writeFileSync(brief,JSON.stringify(source))
  const broken = spawnSync(cli,['check','--workspace-dir',dir,'--all','--json'],{
    cwd:root,encoding:'utf8',windowsHide:true,timeout:60000,env:{...process.env,UI_MANAGER_HOME:join(dir,'test-data')},
  })
  assert.ifError(broken.error)
  assert.notEqual(broken.status,0)
  assert.match(broken.stderr,/MissingView|Missing view/)
})
