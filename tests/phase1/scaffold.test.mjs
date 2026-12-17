import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { writeGeneration, writeInventoryAtomic } from '../../tools/knowledge/scaffold.mjs'
import {
  LICENSE, REF, appendNotice, args, copyExtension, editManifest, fails, makeDirLink, ok, root,
  sandbox, validExtension, withEvidence,
} from './scaffold.support.mjs'

test('scaffolds an offline extension and passes check after replacing the license', t => {
  const dir = sandbox(t)
  const result = ok(args(), dir)
  assert.deepEqual([result.ok, result.mode, result.dryRun, result.files],
    [true, 'generate', false, ['LICENSE.txt', 'NOTICE.md', 'manifest.json']])
  const ext = join(dir, 'extensions', 'design-kit')
  assert.deepEqual(readdirSync(ext).sort(), ['LICENSE.txt', 'NOTICE.md', 'manifest.json'])
  const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'))
  assert.deepEqual([manifest.schemaVersion, manifest.source.id, manifest.source.url, manifest.source.ref],
    [1, 'design-kit', 'https://github.com/example/design-kit', REF])
  assert.deepEqual([manifest.source.version, manifest.source.license, manifest.author, manifest.licensePath],
    [REF.slice(0, 12), 'MIT', 'Example Author', 'LICENSE'])
  assert.ok(manifest.source.coverage.zh && manifest.source.coverage.en && manifest.files.length && manifest.entries.length)
  assert.equal(manifest.entries[0].sourceId, 'design-kit')
  const notice = readFileSync(join(ext, 'NOTICE.md'), 'utf8')
  for (const value of ['Example Design Kit', 'https://github.com/example/design-kit', 'Example Author', 'MIT', REF]) assert.ok(notice.includes(value), value)
  assert.match(readFileSync(join(ext, 'LICENSE.txt'), 'utf8'), /placeholder/i)
  fails(['--check', ext], dir, /placeholder/i)
  writeFileSync(join(ext, 'LICENSE.txt'), LICENSE)
  const checked = ok(['--check', ext], dir)
  assert.deepEqual([checked.ok, checked.mode, checked.id, checked.entries, checked.registration, checked.evidence],
    [true, 'check', 'design-kit', 1, 'pending-review', null])
})
test('dry run reports planned files without writing to disk', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  writeFileSync(inventory, '[]\n')
  const result = ok(args({ 'dry-run': true, 'sync-inventory': 'inventory.json', 'out-dir': 'packages/design-knowledge/extensions' }), dir)
  assert.deepEqual([result.dryRun, result.files, result.inventory.added, result.inventory.changed], [true,
    ['LICENSE.txt', 'NOTICE.md', 'manifest.json'],
    ['packages/design-knowledge/extensions/design-kit/LICENSE.txt',
      'packages/design-knowledge/extensions/design-kit/NOTICE.md',
      'packages/design-knowledge/extensions/design-kit/manifest.json'], true])
  assert.equal(existsSync(join(dir, 'packages')), false)
  assert.equal(readFileSync(inventory, 'utf8'), '[]\n')
})
test('rejects missing or flag-like option values without writing to disk', t => {
  const dir = sandbox(t)
  const base = ['--id', 'design-kit', '--repo', 'example/design-kit', '--ref', REF, '--license', 'MIT', '--author', 'Example Author']
  fails([...base, '--name', '--dry-run', '--out-dir', 'extensions'], dir, /name|value/i)
  fails([...base, '--name', '--out-dir', 'extensions'], dir, /name|value/i)
  fails(args({ name: '--dry-run' }), dir, /name|value/i)
  fails([...base, '--name=', '--out-dir', 'extensions'], dir, /name|value/i)
  fails([...base, '--name', 'Example', '--sync-inventory='], dir, /sync-inventory|value/i)
  const { dir: checkDir, ext } = validExtension(t)
  fails(['--check', ext, '--evidence-dir='], checkDir, /evidence-dir|value/i)
  fails(['--check', ext, '--evidence-dir=   '], checkDir, /evidence-dir|value/i)
  assert.deepEqual(readdirSync(dir), [])
})
test('rejects invalid identifiers, repositories, refs, licenses, traversal and existing directories', t => {
  const dir = sandbox(t)
  for (const id of ['a', 'Aaa', '1abc', 'bad_id', '../escape', 'a'.repeat(65)]) fails(args({ id }), dir, /id/i)
  for (const repo of ['owner', 'owner/repo/extra', 'owner/rep o', '../repo']) fails(args({ repo }), dir, /repo/i)
  for (const ref of ['a'.repeat(39), 'A'.repeat(40), 'g'.repeat(40), REF + '0']) fails(args({ ref }), dir, /ref/i)
  for (const license of ['WTFPL', 'mit', '']) fails(args({ license }), dir, /license/i)
  fails(args({ author: '<script>alert(1)</script>' }), dir, /author/i)
  fails(args({ id: 'target', 'dry-run': true }), dir, /excluded|id|target/i)
  fails(args({ id: 'user-registry' }), dir, /excluded|id|user-registry/i)
  assert.equal(existsSync(join(dir, 'extensions')), false)
  ok(args(), dir)
  const ext = join(dir, 'extensions', 'design-kit')
  const manifest = readFileSync(join(ext, 'manifest.json'), 'utf8')
  fails(args(), dir, /exists/i)
  assert.equal(readFileSync(join(ext, 'manifest.json'), 'utf8'), manifest)
  const protectedDir = join(dir, 'extensions', 'protected')
  mkdirSync(protectedDir)
  writeFileSync(join(protectedDir, 'keep.txt'), 'keep')
  fails(args({ id: 'protected' }), dir, /exists/i)
  assert.equal(readFileSync(join(protectedDir, 'keep.txt'), 'utf8'), 'keep')
})
test('rejects linked ancestors for output, inventory, check and evidence paths', t => {
  const dir = sandbox(t)
  mkdirSync(join(dir, 'real'))
  makeDirLink(join(dir, 'real'), join(dir, 'linked'))
  fails(args({ 'out-dir': 'linked/extensions' }), dir, /link|junction|forbidden/i)
  assert.equal(existsSync(join(dir, 'real', 'extensions')), false)
  mkdirSync(join(dir, 'node_modules', '@ui-manager'), { recursive: true })
  makeDirLink(join(dir, 'real'), join(dir, 'node_modules', '@ui-manager', 'components'))
  fails(args({ 'out-dir': 'node_modules/@ui-manager/components/src' }), dir, /link|junction|forbidden/i)
  writeFileSync(join(dir, 'real', 'inventory.json'), '[]\n')
  fails(args({ 'sync-inventory': 'linked/inventory.json' }), dir, /link|junction|forbidden/i)
  const data = withEvidence(t)
  makeDirLink(join(data.dir, 'extensions'), join(data.dir, 'linked-ext'))
  fails(['--check', join(data.dir, 'linked-ext', 'design-kit')], data.dir, /link|junction/i)
  makeDirLink(data.evidence, join(data.dir, 'linked-evidence'))
  fails(['--check', data.ext, '--evidence-dir', join(data.dir, 'linked-evidence')], data.dir, /link|junction/i)
})
test('rejects hidden and traversing output segments before checking existing ancestors', t => {
  const dir = sandbox(t)
  for (const outDir of ['new-dir/.hidden/demo', 'new-dir/../escape', '../escape']) {
    fails(args({ 'dry-run': true, 'out-dir': outDir }), dir, /hidden|forbidden|traversal|segment/i)
  }
  assert.equal(existsSync(join(dir, 'new-dir')), false)
})
test('rejects forbidden public manifest paths and hidden output directories', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  const blocked = ['.hidden/secret.txt', 'private/notes.md', 'outside/file.txt', '.tmp/x']
  for (const entry of blocked) {
    writeFileSync(inventory, JSON.stringify([entry]) + '\n')
    fails(args({ 'dry-run': true, 'sync-inventory': 'inventory.json' }), dir, /inventory path|excluded path/i)
    assert.equal(readFileSync(inventory, 'utf8'), JSON.stringify([entry]) + '\n')
  }
  writeFileSync(inventory, '[]\n')
  fails(args({ 'sync-inventory': 'inventory.json' }), dir, /extension asset|inventory path/i)
  assert.equal(readFileSync(inventory, 'utf8'), '[]\n')
  for (const outDir of ['.tmp/extensions', '.hidden/extensions', 'private/extensions', 'node_modules/extensions']) {
    fails(args({ 'out-dir': outDir, 'sync-inventory': 'inventory.json' }), dir, /link|junction|forbidden/i)
    fails(args({ 'out-dir': outDir }), dir, /link|junction|forbidden/i)
  }
  assert.equal(existsSync(join(dir, '.tmp')), false)
  assert.equal(existsSync(join(dir, 'extensions')), false)
})
test('matches registered sources and marks unregistered sources as pending review', t => {
  const pending = validExtension(t)
  assert.equal(ok(['--check', pending.ext], pending.dir).registration, 'pending-review')
  const dir = sandbox(t)
  const ui = copyExtension(dir, 'ui-polish')
  const manifestPath = join(ui, 'manifest.json')
  const original = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.equal(ok(['--check', ui], dir).registration, 'registered')
  const cases = [
    [data => { data.source.url = 'https://github.com/evil/repo' }, /registered|url/i],
    [data => { data.source.ref = 'f'.repeat(40); data.source.version = 'f'.repeat(12) }, /registered|ref/i],
    [data => { data.source.license = 'Apache-2.0' }, /registered|license/i],
    [data => { data.licensePath = 'OTHER' }, /registered|licensePath/i],
    [data => { data.noticePath = 'NOTICE.md' }, /registered|noticePath/i],
  ]
  for (const [mutate, pattern] of cases) {
    const data = structuredClone(original)
    mutate(data)
    writeFileSync(manifestPath, JSON.stringify(data, null, 2) + '\n')
    fails(['--check', ui], dir, pattern)
  }
  writeFileSync(manifestPath, JSON.stringify(original, null, 2) + '\n')
  const scroll = copyExtension(dir, 'scrolltide-skill')
  const scrollPath = join(scroll, 'manifest.json')
  const scrollOriginal = JSON.parse(readFileSync(scrollPath, 'utf8'))
  assert.equal(ok(['--check', scroll], dir).registration, 'registered')
  const forbidden = structuredClone(scrollOriginal)
  forbidden.files[0].path = 'skills/scrolltide-ai-studio/library/INDEX.md'
  writeFileSync(scrollPath, JSON.stringify(forbidden, null, 2) + '\n')
  fails(['--check', scroll], dir, /not allowed|path/i)
})
test('check rejects placeholder licenses, unpinned notices, unsafe text, extra files and bad manifests', t => {
  const problems = [
    [ext => writeFileSync(join(ext, 'LICENSE.txt'), 'SCAFFOLD-LICENSE-PLACEHOLDER\n'), /placeholder/i],
    [ext => writeFileSync(join(ext, 'NOTICE.md'), readFileSync(join(ext, 'NOTICE.md'), 'utf8').replaceAll(REF, 'unpinned')), /revision|ref/i],
    [ext => appendNotice(ext, '\n<script>alert(1)</script>\n'), /executable|script/i],
    [ext => appendNotice(ext, '\n/Users/example/secret.txt\n'), /absolute path|local/i],
    [ext => appendNotice(ext, '\npath=/home/user/private\n/tmp/demo.txt\n/var/run/app\n/@fs/workspace\n'), /absolute path|local/i],
    [ext => editManifest(ext, data => { data.author = '/etc/passwd' }), /author|local path/i],
    [ext => writeFileSync(join(ext, 'extra.txt'), 'extra'), /file set|unexpected/i],
    [ext => editManifest(ext, data => { data.files[0].path = '../secret' }), /path/i],
  ]
  for (const [change, pattern] of problems) {
    const { dir, ext } = validExtension(t)
    change(ext)
    fails(['--check', ext], dir, pattern)
  }
})
test('check verifies evidence hashes, license bytes and line ranges with an evidence directory', t => {
  const { dir, ext, evidence, manifestPath, manifest, text } = withEvidence(t)
  assert.equal(ok(['--check', ext, '--evidence-dir', evidence], dir).evidence.files, 2)
  writeFileSync(join(evidence, 'README.md'), 'changed\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /sha256/i)
  writeFileSync(join(evidence, 'README.md'), text)
  writeFileSync(join(evidence, 'LICENSE'), 'different license\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /license|differs/i)
  rmSync(join(evidence, 'LICENSE'))
  fails(['--check', ext, '--evidence-dir', evidence], dir, /missing upstream license/i)
  writeFileSync(join(evidence, 'LICENSE'), LICENSE)
  const ranged = structuredClone(manifest)
  ranged.entries[0].url = ranged.entries[0].url.replace('#L1-L1', '#L1-L9')
  writeFileSync(manifestPath, JSON.stringify(ranged, null, 2) + '\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /line range/i)
  writeFileSync(join(evidence, 'extra.md'), 'extra\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /file set/i)
})
test('check verifies optional upstream notice bytes when evidence is supplied', t => {
  const { dir, ext, evidence, manifestPath, manifest } = withEvidence(t)
  const noticed = structuredClone(manifest)
  noticed.noticePath = 'NOTICE.md'
  writeFileSync(manifestPath, JSON.stringify(noticed, null, 2) + '\n')
  writeFileSync(join(ext, 'UPSTREAM-NOTICE.txt'), 'upstream notice\n')
  writeFileSync(join(evidence, 'NOTICE.md'), 'upstream notice\n')
  assert.equal(ok(['--check', ext, '--evidence-dir', evidence], dir).ok, true)
  writeFileSync(join(evidence, 'NOTICE.md'), 'tampered notice\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /notice|differs/i)
})
test('evidence directory allows upstream skills paths outside public path rules', t => {
  const { dir, ext, evidence, manifestPath, manifest, text } = withEvidence(t)
  const nested = 'skills/review-animations/STANDARDS.md'
  mkdirSync(join(evidence, 'skills/review-animations'), { recursive: true })
  rmSync(join(evidence, 'README.md'))
  writeFileSync(join(evidence, nested), text)
  const updated = structuredClone(manifest)
  updated.files[0].path = nested
  updated.entries[0].sourceKey = nested + '#L1-L1'
  updated.entries[0].url = updated.entries[0].url.replace('README.md', nested)
  writeFileSync(manifestPath, JSON.stringify(updated, null, 2) + '\n')
  assert.equal(ok(['--check', ext, '--evidence-dir', evidence], dir).ok, true)
})
test('sync-inventory merges generated paths in sorted order and is idempotent', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  const original = JSON.parse(readFileSync(join(root, 'tools/quality/public-files.json'), 'utf8'))
  writeFileSync(inventory, JSON.stringify([...original].reverse(), null, 2) + '\n')
  const sync = { 'sync-inventory': 'inventory.json', 'out-dir': 'packages/design-knowledge/extensions' }
  const first = ok(args(sync), dir)
  const added = ['packages/design-knowledge/extensions/design-kit/LICENSE.txt',
    'packages/design-knowledge/extensions/design-kit/NOTICE.md',
    'packages/design-knowledge/extensions/design-kit/manifest.json']
  assert.deepEqual(first.inventory.added, added)
  assert.equal(first.inventory.total, original.length + added.length)
  const merged = JSON.parse(readFileSync(inventory, 'utf8'))
  assert.deepEqual(merged, [...original, ...added].sort())
  assert.equal(new Set(merged).size, merged.length)
  const bytes = readFileSync(inventory, 'utf8')
  rmSync(join(dir, 'packages'), { recursive: true, force: true })
  const second = ok(args(sync), dir)
  assert.deepEqual(second.inventory.added, [])
  assert.equal(second.inventory.changed, false)
  assert.equal(readFileSync(inventory, 'utf8'), bytes)
})
test('sync-inventory rejects illegal paths, duplicate entries and directories outside the working directory', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  writeFileSync(inventory, JSON.stringify(['../escape.txt']) + '\n')
  fails(args({ 'sync-inventory': 'inventory.json' }), dir, /inventory path|excluded path/i)
  assert.equal(readFileSync(inventory, 'utf8'), JSON.stringify(['../escape.txt']) + '\n')
  assert.equal(existsSync(join(dir, 'extensions')), false)
  writeFileSync(inventory, JSON.stringify(['tools/a.txt', 'tools/A.txt']) + '\n')
  fails(args({ 'sync-inventory': 'inventory.json' }), dir, /duplicate/i)
  writeFileSync(inventory, '[]\n')
  const outside = sandbox(t)
  fails(args({ 'out-dir': outside, 'sync-inventory': inventory }), dir, /outside|relative/i)
  assert.equal(readFileSync(inventory, 'utf8'), '[]\n')
  assert.equal(existsSync(join(outside, 'design-kit')), false)
})
test('inventory writes are atomic and failed commits roll back the new extension', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  writeFileSync(inventory, '["old.txt"]\n')
  writeInventoryAtomic(inventory, '["new.txt"]\n')
  assert.equal(readFileSync(inventory, 'utf8'), '["new.txt"]\n')
  assert.deepEqual(readdirSync(dir).filter(name => name.includes('.tmp')), [])
  if (process.platform === 'win32') {
    chmodSync(inventory, 0o444)
    assert.throws(() => writeInventoryAtomic(inventory, '["blocked.txt"]\n'))
    assert.equal(readFileSync(inventory, 'utf8'), '["new.txt"]\n')
    assert.deepEqual(readdirSync(dir).filter(name => name.includes('.tmp')), [])
    chmodSync(inventory, 0o666)
    const cliDir = sandbox(t)
    writeFileSync(join(cliDir, 'inventory.json'), '["tools/old.txt"]\n')
    chmodSync(join(cliDir, 'inventory.json'), 0o444)
    fails(args({ 'sync-inventory': 'inventory.json', 'out-dir': 'packages/design-knowledge/extensions' }), cliDir, /EPERM|permission|rename/i)
    assert.equal(readFileSync(join(cliDir, 'inventory.json'), 'utf8'), '["tools/old.txt"]\n')
    assert.equal(existsSync(join(cliDir, 'packages')), false)
    assert.deepEqual(readdirSync(cliDir).filter(name => name.includes('.tmp')), [])
    chmodSync(join(cliDir, 'inventory.json'), 0o666)
  }
  writeFileSync(join(dir, 'blocker'), 'file')
  const target = join(dir, 'extensions', 'rolled-back')
  const plan = {
    input: { id: 'rolled-back' }, target, files: { 'manifest.json': '{}\n' }, names: ['manifest.json'],
    inventory: { path: join(dir, 'blocker', 'inventory.json'), content: '[]\n', changed: true },
  }
  assert.throws(() => writeGeneration(plan, false))
  assert.equal(existsSync(target), false)
})
