import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const cli = fileURLToPath(new URL('../../tools/knowledge/scaffold.mjs', import.meta.url))
export const root = fileURLToPath(new URL('../../', import.meta.url))
export const REF = '0123456789abcdef0123456789abcdef01234567'
export const LICENSE = 'MIT License\n\nCopyright (c) 2026 Example Author\n\nPermission is hereby granted.\n'

export function args(options = {}) {
  const values = {
    id: 'design-kit', repo: 'example/design-kit', ref: REF, license: 'MIT',
    author: 'Example Author', name: 'Example Design Kit', 'out-dir': 'extensions', ...options,
  }
  return Object.entries(values).flatMap(([key, value]) =>
    value === undefined ? [] : value === true ? ['--' + key] : ['--' + key, value])
}

export function sandbox(t) {
  mkdirSync(join(root, 'target'), { recursive: true })
  const dir = mkdtempSync(join(root, 'target/scaffold-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function run(argv, cwd) {
  return spawnSync(process.execPath, [cli, ...argv], { cwd, encoding: 'utf8', windowsHide: true })
}

export function ok(argv, cwd) {
  const result = run(argv, cwd)
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}

export function fails(argv, cwd, pattern) {
  const result = run(argv, cwd)
  assert.notEqual(result.status, 0, 'expected failure: ' + argv.join(' '))
  assert.match(result.stderr, pattern)
  assert.equal(JSON.parse(result.stderr).ok, false)
}

export const sha256 = text => createHash('sha256').update(text).digest('hex')
export const makeDirLink = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')
export const appendNotice = (ext, text) => writeFileSync(join(ext, 'NOTICE.md'), readFileSync(join(ext, 'NOTICE.md'), 'utf8') + text)

export function editManifest(ext, mutate) {
  const path = join(ext, 'manifest.json')
  const data = JSON.parse(readFileSync(path, 'utf8'))
  mutate(data)
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}

export function copyExtension(dir, id) {
  const target = join(dir, 'extensions', id)
  mkdirSync(target, { recursive: true })
  for (const name of ['manifest.json', 'NOTICE.md', 'LICENSE.txt']) {
    writeFileSync(join(target, name), readFileSync(join(root, 'packages/design-knowledge/extensions', id, name)))
  }
  return target
}

export function validExtension(t) {
  const dir = sandbox(t)
  ok(args(), dir)
  const ext = join(dir, 'extensions', 'design-kit')
  writeFileSync(join(ext, 'LICENSE.txt'), LICENSE)
  assert.equal(ok(['--check', ext], dir).ok, true)
  return { dir, ext }
}

export function withEvidence(t) {
  const dir = sandbox(t)
  ok(args(), dir)
  const ext = join(dir, 'extensions', 'design-kit')
  writeFileSync(join(ext, 'LICENSE.txt'), LICENSE)
  const evidence = join(dir, 'evidence')
  mkdirSync(evidence)
  const text = 'line one\nline two\nline three\n'
  writeFileSync(join(evidence, 'README.md'), text)
  writeFileSync(join(evidence, 'LICENSE'), LICENSE)
  const manifestPath = join(ext, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.files[0].sha256 = sha256(text)
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  return { dir, ext, evidence, manifestPath, manifest, text }
}
