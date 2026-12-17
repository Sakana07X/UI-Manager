import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../../tools/knowledge/scaffold.mjs', import.meta.url))
const root = fileURLToPath(new URL('../../', import.meta.url))
const REF = '0123456789abcdef0123456789abcdef01234567'
const LICENSE = 'MIT License\n\nCopyright (c) 2026 Example Author\n\nPermission is hereby granted.\n'

function args(options = {}) {
  const values = {
    id: 'design-kit', repo: 'example/design-kit', ref: REF, license: 'MIT',
    author: 'Example Author', name: 'Example Design Kit', 'out-dir': 'extensions', ...options,
  }
  return Object.entries(values).flatMap(([key, value]) =>
    value === undefined ? [] : value === true ? ['--' + key] : ['--' + key, value])
}

function sandbox(t) {
  mkdirSync(join(root, 'target'), { recursive: true })
  const dir = mkdtempSync(join(root, 'target/scaffold-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function run(argv, cwd) {
  return spawnSync(process.execPath, [cli, ...argv], { cwd, encoding: 'utf8', windowsHide: true })
}

function ok(argv, cwd) {
  const result = run(argv, cwd)
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}

function fails(argv, cwd, pattern) {
  const result = run(argv, cwd)
  assert.notEqual(result.status, 0, 'expected failure: ' + argv.join(' '))
  assert.match(result.stderr, pattern)
  assert.equal(JSON.parse(result.stderr).ok, false)
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

function validExtension(t) {
  const dir = sandbox(t)
  ok(args(), dir)
  const ext = join(dir, 'extensions', 'design-kit')
  writeFileSync(join(ext, 'LICENSE.txt'), LICENSE)
  assert.equal(ok(['--check', ext], dir).ok, true)
  return { dir, ext }
}

function withEvidence(t) {
  const dir = sandbox(t)
  ok(args(), dir)
  const ext = join(dir, 'extensions', 'design-kit')
  writeFileSync(join(ext, 'LICENSE.txt'), LICENSE)
  const evidence = join(dir, 'evidence')
  mkdirSync(evidence)
  const text = 'line one\nline two\nline three\n'
  writeFileSync(join(evidence, 'README.md'), text)
  const manifestPath = join(ext, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.files[0].sha256 = sha256(text)
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  return { dir, ext, evidence, manifestPath, manifest, text }
}

test('scaffolds an offline extension and passes check after replacing the license', t => {
  const dir = sandbox(t)
  const result = ok(args(), dir)
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'generate')
  assert.equal(result.dryRun, false)
  assert.deepEqual(result.files, ['LICENSE.txt', 'NOTICE.md', 'manifest.json'])
  const ext = join(dir, 'extensions', 'design-kit')
  assert.deepEqual(readdirSync(ext).sort(), ['LICENSE.txt', 'NOTICE.md', 'manifest.json'])
  const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'))
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.source.id, 'design-kit')
  assert.equal(manifest.source.url, 'https://github.com/example/design-kit')
  assert.equal(manifest.source.ref, REF)
  assert.equal(manifest.source.version, REF.slice(0, 12))
  assert.equal(manifest.source.license, 'MIT')
  assert.equal(manifest.author, 'Example Author')
  assert.equal(manifest.licensePath, 'LICENSE')
  assert.ok(manifest.source.coverage.zh && manifest.source.coverage.en)
  assert.ok(manifest.files.length > 0 && manifest.entries.length > 0)
  assert.equal(manifest.entries[0].sourceId, 'design-kit')
  const notice = readFileSync(join(ext, 'NOTICE.md'), 'utf8')
  for (const value of ['Example Design Kit', 'https://github.com/example/design-kit', 'Example Author', 'MIT', REF]) {
    assert.ok(notice.includes(value), value)
  }
  assert.match(readFileSync(join(ext, 'LICENSE.txt'), 'utf8'), /placeholder/i)
  fails(['--check', ext], dir, /placeholder/i)
  writeFileSync(join(ext, 'LICENSE.txt'), LICENSE)
  const checked = ok(['--check', ext], dir)
  assert.equal(checked.ok, true)
  assert.equal(checked.mode, 'check')
  assert.equal(checked.id, 'design-kit')
  assert.equal(checked.entries, 1)
  assert.equal(checked.evidence, null)
})

test('dry run reports planned files without writing to disk', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  writeFileSync(inventory, '[]\n')
  const result = ok(args({ 'dry-run': true, 'sync-inventory': 'inventory.json' }), dir)
  assert.equal(result.dryRun, true)
  assert.deepEqual(result.files, ['LICENSE.txt', 'NOTICE.md', 'manifest.json'])
  assert.deepEqual(result.inventory.added, [
    'extensions/design-kit/LICENSE.txt', 'extensions/design-kit/NOTICE.md', 'extensions/design-kit/manifest.json',
  ])
  assert.equal(result.inventory.changed, true)
  assert.equal(existsSync(join(dir, 'extensions')), false)
  assert.equal(readFileSync(inventory, 'utf8'), '[]\n')
})

test('rejects invalid identifiers, repositories, refs, licenses, traversal and existing directories', t => {
  const dir = sandbox(t)
  for (const id of ['a', 'Aaa', '1abc', 'bad_id', '../escape', 'a'.repeat(65)]) {
    fails(args({ id }), dir, /id/i)
  }
  for (const repo of ['owner', 'owner/repo/extra', 'owner/rep o', '../repo']) {
    fails(args({ repo }), dir, /repo/i)
  }
  for (const ref of ['a'.repeat(39), 'A'.repeat(40), 'g'.repeat(40), REF + '0']) {
    fails(args({ ref }), dir, /ref/i)
  }
  for (const license of ['WTFPL', 'mit', '']) fails(args({ license }), dir, /license/i)
  fails(args({ author: '<script>alert(1)</script>' }), dir, /author/i)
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

test('check rejects placeholder licenses, unpinned notices, unsafe text, extra files and bad manifests', t => {
  const problems = [
    ['placeholder', ext => writeFileSync(join(ext, 'LICENSE.txt'), 'SCAFFOLD-LICENSE-PLACEHOLDER\n'), /placeholder/i],
    ['missing ref', ext => {
      const path = join(ext, 'NOTICE.md')
      writeFileSync(path, readFileSync(path, 'utf8').replaceAll(REF, 'unpinned'))
    }, /revision|ref/i],
    ['script', ext => {
      const path = join(ext, 'NOTICE.md')
      writeFileSync(path, readFileSync(path, 'utf8') + '\n<script>alert(1)</script>\n')
    }, /executable|script/i],
    ['local path', ext => {
      const path = join(ext, 'NOTICE.md')
      writeFileSync(path, readFileSync(path, 'utf8') + '\n/Users/example/secret.txt\n')
    }, /absolute path|local/i],
    ['extra file', ext => writeFileSync(join(ext, 'extra.txt'), 'extra'), /file set|unexpected/i],
    ['bad manifest path', ext => {
      const path = join(ext, 'manifest.json')
      const data = JSON.parse(readFileSync(path, 'utf8'))
      data.files[0].path = '../secret'
      writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
    }, /path/i],
  ]
  for (const [, change, pattern] of problems) {
    const { dir, ext } = validExtension(t)
    change(ext)
    fails(['--check', ext], dir, pattern)
  }
})

test('check verifies evidence hashes and line ranges when an evidence directory is supplied', t => {
  const { dir, ext, evidence, manifestPath, manifest, text } = withEvidence(t)
  assert.equal(ok(['--check', ext, '--evidence-dir', evidence], dir).evidence.files, 1)
  writeFileSync(join(evidence, 'README.md'), 'changed\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /sha256/i)
  writeFileSync(join(evidence, 'README.md'), text)
  const ranged = structuredClone(manifest)
  ranged.entries[0].url = ranged.entries[0].url.replace('#L1-L1', '#L1-L9')
  writeFileSync(manifestPath, JSON.stringify(ranged, null, 2) + '\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /line range/i)
  writeFileSync(join(evidence, 'extra.md'), 'extra\n')
  fails(['--check', ext, '--evidence-dir', evidence], dir, /file set/i)
})

test('sync-inventory merges generated paths in sorted order and is idempotent', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  const original = JSON.parse(readFileSync(join(root, 'tools/quality/public-files.json'), 'utf8'))
  writeFileSync(inventory, JSON.stringify([...original].reverse(), null, 2) + '\n')
  const first = ok(args({ 'sync-inventory': 'inventory.json' }), dir)
  const added = ['extensions/design-kit/LICENSE.txt', 'extensions/design-kit/NOTICE.md', 'extensions/design-kit/manifest.json']
  assert.deepEqual(first.inventory.added, added)
  assert.equal(first.inventory.total, original.length + added.length)
  const merged = JSON.parse(readFileSync(inventory, 'utf8'))
  assert.deepEqual(merged, [...original, ...added].sort())
  assert.equal(new Set(merged).size, merged.length)
  const bytes = readFileSync(inventory, 'utf8')
  rmSync(join(dir, 'extensions'), { recursive: true, force: true })
  const second = ok(args({ 'sync-inventory': 'inventory.json' }), dir)
  assert.deepEqual(second.inventory.added, [])
  assert.equal(second.inventory.changed, false)
  assert.equal(readFileSync(inventory, 'utf8'), bytes)
})

test('sync-inventory rejects illegal paths, duplicate entries and directories outside the working directory', t => {
  const dir = sandbox(t)
  const inventory = join(dir, 'inventory.json')
  writeFileSync(inventory, JSON.stringify(['../escape.txt']) + '\n')
  fails(args({ 'sync-inventory': 'inventory.json' }), dir, /inventory path/i)
  assert.equal(readFileSync(inventory, 'utf8'), JSON.stringify(['../escape.txt']) + '\n')
  assert.equal(existsSync(join(dir, 'extensions')), false)
  writeFileSync(inventory, JSON.stringify(['a.txt', 'A.txt']) + '\n')
  fails(args({ 'sync-inventory': 'inventory.json' }), dir, /duplicate/i)
  writeFileSync(inventory, '[]\n')
  const outside = sandbox(t)
  fails(args({ 'out-dir': outside, 'sync-inventory': inventory }), dir, /outside|relative/i)
  assert.equal(readFileSync(inventory, 'utf8'), '[]\n')
  assert.equal(existsSync(join(outside, 'design-kit')), false)
})
