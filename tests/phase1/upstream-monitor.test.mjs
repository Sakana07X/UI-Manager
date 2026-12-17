import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { compareUpstream, loadBaseline, renderJsonReport, renderMarkdownReport } from '../../tools/knowledge/upstream-monitor.mjs'

const root = resolve(import.meta.dirname, '../..')
const monitorPath = join(root, 'tools/knowledge/upstream-monitor.mjs')
const workflowPath = join(root, '.github/workflows/upstream-monitor.yml')
const baseline = loadBaseline()
const fakeToken = ['ghp', 'T'.repeat(24)].join('_')
const opaqueToken = 'opaque' + 'Q'.repeat(24)
const localPath = ['C:', 'Users', 'rowan', 'cache.txt'].join('\\')

function makeWorkspace(t) {
  const target = join(root, 'target')
  mkdirSync(target, { recursive: true })
  const dir = mkdtempSync(join(target, 'upstream-monitor-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function baseSnapshot() {
  const sources = Object.fromEntries(baseline.sources.map(source => [
    source.id, { status: 'ok', defaultBranch: 'main', ref: source.ref, license: source.license },
  ]))
  const icons = Object.fromEntries(baseline.icons.map(icon => [
    icon.sourceId, { status: 'ok', version: icon.version, license: icon.license },
  ]))
  return { schemaVersion: 1, mode: 'offline-fixture', capturedAt: '2026-01-05T03:00:00.000Z', sources, icons }
}

function mixedSnapshot() {
  const snapshot = baseSnapshot()
  const [first, second, third] = baseline.sources
  snapshot.sources[first.id] = { ...snapshot.sources[first.id], ref: 'b'.repeat(40) }
  snapshot.sources[second.id] = { ...snapshot.sources[second.id], license: 'GPL-3.0-only' }
  snapshot.sources[third.id] = { status: 'fetch-error', error: 'HTTP 503 upstream unavailable' }
  const [firstIcon, secondIcon] = baseline.icons
  snapshot.icons[firstIcon.sourceId] = { ...snapshot.icons[firstIcon.sourceId], version: '9.9.9' }
  snapshot.icons[secondIcon.sourceId] = { ...snapshot.icons[secondIcon.sourceId], license: 'Apache-2.0' }
  return snapshot
}

function hasNoLeak(text) {
  const forbidden = [root, root.replaceAll('\\', '/'), localPath, fakeToken, 'GITHUB_TOKEN', '${{', 'process.env']
  return forbidden.every(item => !text.includes(item)) && !/[A-Za-z]:[\\/]/.test(text)
}

function makeBaselineRoot(t, mutate = lock => lock) {
  const dir = makeWorkspace(t)
  cpSync(
    join(root, 'packages/design-knowledge/extensions'),
    join(dir, 'packages/design-knowledge/extensions'),
    { recursive: true },
  )
  const licenseDir = join(dir, 'registry/core/shared/icons/licenses')
  mkdirSync(licenseDir, { recursive: true })
  for (const fileName of ['lucide.txt', 'tabler.txt', 'ph.txt', 'heroicons.txt']) {
    copyFileSync(join(root, 'registry/core/shared/icons/licenses', fileName), join(licenseDir, fileName))
  }
  const lock = JSON.parse(readFileSync(join(root, 'registry/public-icons.lock.json'), 'utf8'))
  mutate(lock)
  writeFileSync(join(dir, 'registry/public-icons.lock.json'), JSON.stringify(lock))
  return dir
}

test('loadBaseline loads 20 extension sources and 4 icon packages', () => {
  assert.equal(baseline.schemaVersion, 1)
  assert.equal(baseline.sources.length, 20)
  assert.equal(baseline.icons.length, 4)
  assert.equal(new Set(baseline.sources.map(row => row.id)).size, 20)
  assert.equal(new Set(baseline.icons.map(row => row.sourceId)).size, 4)
  for (const source of baseline.sources) {
    assert.match(source.url, /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
    assert.match(source.ref, /^[0-9a-f]{40}$/)
    assert.match(source.repo, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
    assert.ok(source.name && source.version && source.license)
  }
  const licenses = Object.fromEntries(baseline.icons.map(icon => [icon.sourceId, icon.license]))
  assert.deepEqual(licenses, {
    'lucide-icons': 'ISC', 'tabler-icons': 'MIT', 'phosphor-icons': 'MIT', 'heroicons': 'MIT',
  })
  for (const icon of baseline.icons) {
    assert.equal(icon.upstreamRef, icon.package + '@' + icon.version)
    assert.equal(icon.licensePath, 'registry/core/shared/icons/licenses/' + icon.package.split('/')[1] + '.txt')
  }
})

test('baseline rejects arbitrary or mismatched icon license paths', t => {
  const mutations = [
    lock => { lock.entries[0].licensePath = 'packages/design-knowledge/extensions/ui-ux-pro-max/manifest.json' },
    lock => { lock.entries[0].licensePath = 'registry/core/shared/icons/licenses/tabler.txt' },
    lock => { lock.entries[0].upstreamRef = '@iconify-json/tabler@1.2.166' },
    lock => { delete lock.entries[0].licensePath },
  ]
  for (const mutate of mutations) {
    const dir = makeBaselineRoot(t, mutate)
    assert.throws(() => loadBaseline(dir), /license path|Unregistered icon package/i)
  }
})

test('baseline rejects unexpected icon license text', t => {
  const dir = makeBaselineRoot(t)
  writeFileSync(join(dir, 'registry/core/shared/icons/licenses/lucide.txt'), 'MIT License\n')
  assert.throws(() => loadBaseline(dir), /Unexpected public license text: lucide-icons/)
  const second = makeBaselineRoot(t)
  writeFileSync(join(second, 'registry/core/shared/icons/licenses/tabler.txt'), 'ISC License\n')
  assert.throws(() => loadBaseline(second), /Unexpected public license text: tabler-icons/)
})

test('baseline rejects linked icon license parent directories', t => {
  const dir = makeBaselineRoot(t)
  const licenseDir = join(dir, 'registry/core/shared/icons/licenses')
  const moved = join(dir, 'registry/core/shared/icons/licenses-real')
  renameSync(licenseDir, moved)
  symlinkSync(moved, licenseDir, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => loadBaseline(dir), /invalid or linked path/)
})

test('baseline rejects linked extension or lock parent paths', t => {
  const dir = makeBaselineRoot(t)
  const packages = join(dir, 'packages')
  const movedPackages = join(dir, 'packages-real')
  renameSync(packages, movedPackages)
  symlinkSync(movedPackages, packages, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => loadBaseline(dir), /invalid or linked path/)
  const second = makeBaselineRoot(t)
  const registry = join(second, 'registry')
  const movedRegistry = join(second, 'registry-real')
  renameSync(registry, movedRegistry)
  symlinkSync(movedRegistry, registry, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => loadBaseline(second), /invalid or linked path/)
})

test('compareUpstream classifies all four statuses', () => {
  const snapshot = mixedSnapshot()
  const result = compareUpstream(baseline, snapshot)
  assert.equal(result.mode, 'offline-fixture')
  assert.equal(result.generatedAt, snapshot.capturedAt)
  assert.equal(result.blocking, true)
  assert.equal(result.needsReview, true)
  assert.deepEqual(result.summary, {
    total: 24, 'up-to-date': 19, 'update-available': 2, 'license-drift': 2, 'fetch-error': 1,
  })
  const byId = new Map(result.results.map(row => [row.id, row]))
  assert.equal(byId.get(baseline.sources[0].id).status, 'update-available')
  assert.equal(byId.get(baseline.sources[1].id).status, 'license-drift')
  assert.equal(byId.get(baseline.sources[2].id).status, 'fetch-error')
  assert.equal(byId.get(baseline.sources[3].id).status, 'up-to-date')
  assert.equal(byId.get(baseline.icons[0].sourceId).status, 'update-available')
  assert.equal(byId.get(baseline.icons[1].sourceId).status, 'license-drift')
  const drift = byId.get(baseline.sources[1].id)
  assert.equal(drift.upstream.license, 'gpl-3.0-only')
  assert.ok(drift.changes.some(change => change.startsWith('license:')))
  const empty = compareUpstream(baseline, {})
  assert.equal(empty.summary['fetch-error'], 24)
  assert.equal(empty.blocking, false)
  assert.equal(empty.degraded, true)
  assert.equal(empty.needsReview, true)
})

test('renders sanitized Markdown and JSON reports', () => {
  const snapshot = mixedSnapshot()
  snapshot.sources[baseline.sources[2].id].error = 'HTTP 503 ' + fakeToken + ' ' + localPath + ' $GITHUB_TOKEN'
  const result = compareUpstream(baseline, snapshot)
  const markdown = renderMarkdownReport(result)
  const parsed = JSON.parse(renderJsonReport(result))
  assert.equal(parsed.summary['license-drift'], 2)
  assert.equal(parsed.results.length, 24)
  assert.ok(hasNoLeak(markdown))
  assert.ok(hasNoLeak(JSON.stringify(parsed)))
  assert.match(markdown, /\| Status \| Count \|/)
  assert.match(markdown, /\| `license-drift` \| 2 \|/)
  assert.match(markdown, /## license-drift \(2\)/)
  assert.match(markdown, /## update-available \(2\)/)
  assert.match(markdown, /## fetch-error \(1\)/)
  assert.match(markdown, /## up-to-date \(19\)/)
  assert.match(markdown, /BLOCKING/)
  assert.match(markdown, /Verification warnings/)
  assert.match(markdown, /knowledge:scaffold --check/)
  assert.match(markdown, /npm run test:sync/)
  assert.match(markdown, /offline sync validation/i)
  assert.match(markdown, /maintainer review checklist/i)
})

test('CLI offline fixture writes reports and check-baseline exits zero', t => {
  const dir = makeWorkspace(t)
  const fixture = join(dir, 'fixture.json')
  const outMd = join(dir, 'nested/report.md')
  const outJson = join(dir, 'nested/report.json')
  const snapshot = mixedSnapshot()
  snapshot.sources[baseline.sources[3].id].defaultBranch = 'main-' + opaqueToken
  writeFileSync(fixture, JSON.stringify(snapshot))
  const env = { ...process.env, GITHUB_TOKEN: opaqueToken }
  const args = [monitorPath, '--offline-fixture', fixture, '--out-md', outMd, '--out-json', outJson]
  const run = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', windowsHide: true })
  assert.equal(run.status, 0, run.stderr)
  const markdown = readFileSync(outMd, 'utf8')
  const json = readFileSync(outJson, 'utf8')
  assert.equal(markdown, run.stdout)
  assert.equal(JSON.parse(json).summary.total, 24)
  assert.ok(hasNoLeak(markdown) && hasNoLeak(json))
  assert.ok(!markdown.includes(opaqueToken) && !json.includes(opaqueToken))
  const checked = spawnSync(process.execPath, [monitorPath, '--check-baseline'], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.equal(checked.status, 0, checked.stderr)
  assert.deepEqual(JSON.parse(checked.stdout), { ok: true, sources: 20, iconPackages: 4 })
  const conflict = spawnSync(process.execPath, [monitorPath, '--live', '--offline-fixture', fixture], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.notEqual(conflict.status, 0)
})

test('workflow pins actions, minimizes permissions and updates one fixed issue', () => {
  const text = readFileSync(workflowPath, 'utf8').replaceAll('\r\n', '\n')
  assert.ok(!text.includes('\r'))
  assert.match(text, /cron:\s*['"]0 3 \* \* 1['"]/)
  assert.match(text, /workflow_dispatch:[\s\S]*?create_issue:[\s\S]*?default:\s*false[\s\S]*?type:\s*boolean/)
  assert.equal(text.match(/^permissions:\n(?:  [^\n]*\n)+/m)?.[0], 'permissions:\n  contents: read\n')
  assert.match(text, /^ {4}permissions:\n {6}issues: write$/m)
  assert.match(text, /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1/)
  assert.match(text, /persist-credentials:\s*false/)
  assert.match(text, /actions\/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce/)
  assert.match(text, /node-version:\s*["']24\.20\.0["']/)
  for (const match of text.matchAll(/uses:\s*([^\s#]+)/g)) {
    assert.match(match[1], /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/)
  }
  assert.match(text, /GITHUB_STEP_SUMMARY/)
  assert.match(text, /if:\s*always\(\)/)
  assert.match(text, /actions\/upload-artifact@[0-9a-f]{40}/)
  assert.match(text, /retention-days:\s*14/)
  assert.match(text, /GH_REPO:\s*\$\{\{\s*github\.repository\s*\}\}/)
  assert.match(text, /--search .*author:app\/github-actions/)
  assert.match(text, /github-actions\[bot\]/)
  assert.match(text, /--repo "\$GH_REPO"/)
  assert.match(text, /\[Upstream Monitor\] Scheduled review/)
  assert.match(text, /gh issue reopen/)
  assert.match(text, /error_ids/)
  assert.match(text, /create_issue\s*==\s*true/)
  assert.doesNotMatch(text, /\bgit\s+push\b|\bgh\s+pr\s+create\b|contents:\s*write|pull-requests:\s*write|\brm\s+-rf\b|ci\.yml/)
})
