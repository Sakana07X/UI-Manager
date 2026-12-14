import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { checkSnapshot } from './check-snapshot.mjs'

const base = resolve(import.meta.dirname, '../..')
const target = join(base, 'target')
const cli = join(target, 'debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
const example = join(base, 'packages/target-vue3/example')
const view = 'src/views/OrdersView.vue'

function fixture(t) {
  const temp = mkdtempDisposableSync(join(target, 'hooks-test-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(temp.path)), realpathSync(target))
    assert.ok(basename(temp.path).startsWith('hooks-test-'))
    temp.remove()
  })
  const root = join(temp.path, 'workspace')
  for (const file of ['.ui-manager.json', '.ui-manager/lock.json', '.ui-manager/generated.json',
    'src', 'tsconfig.json', 'index.html']) {
    cpSync(join(example, file), join(root, file), { recursive: true })
  }
  function invoke(args, asJson = true) {
    const run = spawnSync(cli, [...args, '--workspace-dir', root, ...(asJson ? ['--json'] : [])], {
      encoding: 'utf8', windowsHide: true,
      env: { ...process.env, UI_MANAGER_HOME: join(temp.path, 'state') },
    })
    if (run.error) throw run.error
    const output = (run.stdout.trim() || run.stderr.trim())
    if (!asJson) return { status: run.status, output }
    const data = JSON.parse(output)
    return { status: run.status, output, data: data.details ?? data }
  }
  function gate(level) {
    const file = join(root, '.ui-manager.json')
    const brief = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(file, JSON.stringify({...brief, gateLevel: level}, null, 2) + '\n')
  }
  return { root, invoke, gate }
}

test('hook CLI: real capability labels, output streams, repeated failure and pause', t => {
  const { root, invoke, gate } = fixture(t)
  const hook = (cap, file, json = true) => invoke(['hook', '--capability', cap, '--file', file], json)
  const generated = 'src/ui-gen/layout.css'
  for (const mode of ['pre-write', 'post-write', 'none']) {
    const result = hook(mode, generated)
    assert.equal(result.status, 2, result.output)
    assert.equal(result.data.decision, mode === 'pre-write' ? 'deny' : 'report')
    assert.equal(result.data.capability, mode)
    assert.equal(result.data.lines.length, 3)
    assert.ok(!result.data.receipt)
  }
  const text = hook('pre-write', generated, false)
  assert.equal(text.status, 2)
  assert.equal(text.output.split(/\r?\n/).length, 3, text.output)
  assert.equal(hook('none', view).data.rule, 'MANUAL')
  const file = join(root, view)
  const source = readFileSync(file, 'utf8')
  writeFileSync(file, source + '\n<style scoped>.bad { color: #c00 }</style>\n')
  const first = hook('post-write', view)
  assert.equal(first.status, 2, first.output)
  assert.equal(first.data.rule, 'UI001')
  assert.equal(first.data.stopRetry, false)
  assert.equal(hook('post-write', view).data.stopRetry, true)
  assert.equal(invoke(['hook', '--pause']).data.remainingSeconds, 900)
  assert.equal(hook('post-write', view).data.rule, 'ON_DEMAND')
  assert.equal(hook('pre-write', generated).status, 2)
  assert.equal(invoke(['hook', '--resume']).data.remainingSeconds, 0)
  assert.equal(hook('post-write', view).status, 2)
  gate('L0')
  assert.equal(hook('post-write', view).data.rule, 'ON_DEMAND')
  assert.equal(hook('pre-write', generated).status, 2)
  gate('L2')
  writeFileSync(file, source)
  writeFileSync(join(root, generated), '/* drift */')
  const pre = hook('pre-write', view)
  assert.equal(pre.status, 2, pre.output)
  assert.equal(pre.data.decision, 'deny')
})

test('separate full CLI validation: Vue warning changes outcome at L3', t => {
  const { root, invoke, gate } = fixture(t)
  const file = join(root, view)
  const source = readFileSync(file, 'utf8')
  const changed = source.replace('<template>', '<template><i class="transition-all"></i>')
  assert.notEqual(source, changed)
  writeFileSync(file, changed)
  const normal = invoke(['check'])
  assert.equal(normal.status, 0, normal.output)
  assert.ok(normal.data.warnings > 0, normal.output)
  assert.match(normal.data.receipt, /^UIM-PASS-/)
  gate('L3')
  const strict = invoke(['check', '--all'])
  assert.equal(strict.status, 2, strict.output)
  assert.match(strict.output, /VUE002/)
  assert.ok(!strict.data.receipt)
})

test('isolated snapshot example: floor, independent kind and generated drift', t => {
  const { root, gate } = fixture(t)
  assert.throws(() => checkSnapshot('candidate', root), /Required gate/)
  gate('L3')
  const staged = checkSnapshot('staged', root)
  const candidate = checkSnapshot('candidate', root)
  assert.equal(candidate.gitVerified, false)
  assert.equal(candidate.digest, staged.digest)
  assert.notEqual(candidate.localIndex, staged.localIndex)
  writeFileSync(join(root, 'src/ui-gen/extra.css'), 'body{}')
  assert.throws(() => checkSnapshot('candidate', root), /inventory mismatch/)
})
