import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { compareUpstream, loadBaseline, renderJsonReport, renderMarkdownReport } from '../../tools/knowledge/upstream-monitor.mjs'
import {
  assertAllowedUrl, githubCommitUrl, githubRepoUrl, npmLatestUrl, sanitizeText, validatePackageName, validateRepo,
} from '../../tools/knowledge/upstream-security.mjs'
import { collectLiveSnapshot, DEFAULT_TIMEOUT_MS, fetchJson } from '../../tools/knowledge/upstream-live.mjs'

const root = resolve(import.meta.dirname, '../..')
const monitorPath = join(root, 'tools/knowledge/upstream-monitor.mjs')
const workflowPath = join(root, '.github/workflows/upstream-monitor.yml')
const baseline = loadBaseline()
const fakeToken = ['ghp', 'T'.repeat(24)].join('_')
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

function response(status, body) {
  return { status, url: '', headers: new Headers(), text: async () => JSON.stringify(body) }
}

function hasNoLeak(text) {
  const forbidden = [root, root.replaceAll('\\', '/'), localPath, fakeToken, 'GITHUB_TOKEN', '${{', 'process.env']
  return forbidden.every(item => !text.includes(item)) && !/[A-Za-z]:[\\/]/.test(text)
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
  for (const icon of baseline.icons) {
    assert.equal(icon.upstreamRef, icon.package + '@' + icon.version)
    assert.ok(icon.package.startsWith('@iconify-json/'))
    assert.ok(icon.licensePath.startsWith('registry/') && icon.license)
  }
  assert.deepEqual(baseline.icons.map(row => row.license).sort(), ['ISC', 'MIT', 'MIT', 'MIT'])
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
  assert.equal(drift.upstream.license, 'GPL-3.0-only')
  assert.ok(drift.changes.some(change => change.startsWith('license:')))
  const empty = compareUpstream(baseline, {})
  assert.equal(empty.summary['fetch-error'], 24)
  assert.equal(empty.blocking, false)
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
  writeFileSync(fixture, JSON.stringify(mixedSnapshot()))
  const env = { ...process.env, GITHUB_TOKEN: fakeToken }
  const args = [monitorPath, '--offline-fixture', fixture, '--out-md', outMd, '--out-json', outJson]
  const run = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', windowsHide: true })
  assert.equal(run.status, 0, run.stderr)
  const markdown = readFileSync(outMd, 'utf8')
  const json = readFileSync(outJson, 'utf8')
  assert.equal(markdown, run.stdout)
  assert.equal(JSON.parse(json).summary.total, 24)
  assert.ok(hasNoLeak(markdown) && hasNoLeak(json))
  const checked = spawnSync(process.execPath, [monitorPath, '--check-baseline'], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.equal(checked.status, 0, checked.stderr)
  assert.deepEqual(JSON.parse(checked.stdout), { ok: true, sources: 20, iconPackages: 4 })
  const conflict = spawnSync(process.execPath, [monitorPath, '--live', '--offline-fixture', fixture], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.notEqual(conflict.status, 0)
})

test('host allowlist rejects unsafe URLs and invalid repository or package names', () => {
  const valid = ['https://api.github.com/repos/a/b', 'https://registry.npmjs.org/%40iconify-json%2Flucide/latest']
  for (const url of valid) assert.equal(assertAllowedUrl(url), url)
  const invalid = [
    'http://api.github.com/repos/a/b', 'https://evil.example/repos/a/b', 'https://api.github.com.evil.example/x',
    'https://127.0.0.1/', 'https://localhost/', 'https://10.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/',
    'https://user:pass@api.github.com/repos/a/b', 'https://api.github.com:8443/repos/a/b',
    'https://api.github.com/repos/a/../b', 'https://api.github.com/repos/a/%2e%2e/b',
    'https://api.github.com/repos/a/%252e%252e/b', 'file:///etc/passwd', 'https://api.github.com/repos/a/b?x=1',
  ]
  for (const url of invalid) assert.throws(() => assertAllowedUrl(url), Error, url)
  assert.equal(githubRepoUrl('owner/repo'), 'https://api.github.com/repos/owner/repo')
  assert.match(githubCommitUrl('owner/repo', 'feature/topic'), /\/commits\/feature%2Ftopic$/)
  assert.equal(npmLatestUrl('@iconify-json/lucide'), 'https://registry.npmjs.org/%40iconify-json%2Flucide/latest')
  for (const repo of ['../x', 'owner/../repo', 'owner', 'owner/repo/extra', 'owner/repo?x', 'owner/..']) {
    assert.throws(() => validateRepo(repo), Error, repo)
  }
  for (const name of ['../evil', '@scope/../x', 'foo bar', 'UPPER', 'a/b/c']) {
    assert.throws(() => validatePackageName(name), Error, name)
  }
  assert.throws(() => githubCommitUrl('owner/repo', '../main'), Error)
})

test('fetchJson enforces redirects, headers and token redaction', async () => {
  let captured
  const mock = async (url, options) => {
    captured = { url, options }
    return response(200, { ok: true })
  }
  const json = await fetchJson('https://api.github.com/repos/a/b', { fetchImpl: mock, token: fakeToken })
  assert.deepEqual(json, { ok: true })
  assert.equal(captured.options.headers.Authorization, 'Bearer ' + fakeToken)
  assert.equal(captured.options.redirect, 'error')
  assert.equal(captured.options.credentials, 'omit')
  assert.ok(captured.options.signal instanceof AbortSignal)
  await fetchJson('https://registry.npmjs.org/%40iconify-json%2Flucide/latest', { fetchImpl: mock, token: fakeToken })
  assert.equal(captured.options.headers.Authorization, undefined)
  const redirected = async () => ({ status: 200, url: 'https://evil.example/escape', headers: new Headers(), text: async () => '{}' })
  await assert.rejects(() => fetchJson('https://api.github.com/repos/a/b', { fetchImpl: redirected }), /host|allowlist/i)
  const failing = async () => {
    throw new Error('boom ' + fakeToken + ' ' + localPath + ' $GITHUB_TOKEN')
  }
  await assert.rejects(
    () => fetchJson('https://api.github.com/repos/a/b', { fetchImpl: failing, token: fakeToken }),
    error => !error.message.includes(fakeToken) && !error.message.includes(localPath) &&
      !error.message.includes('GITHUB_TOKEN') && !error.message.includes('${{'),
  )
  assert.equal(sanitizeText('Bearer ' + fakeToken), 'Bearer [redacted]')
})

test('live collector isolates per-source failures without leaking credentials', async () => {
  const mock = async (url, options) => {
    if (url.startsWith('https://api.github.com/')) assert.equal(options.headers.Authorization, 'Bearer ' + fakeToken)
    else assert.equal(options.headers.Authorization, undefined)
    if (url === 'https://api.github.com/repos/owner/alpha') return response(503, { message: 'busy' })
    if (url === 'https://api.github.com/repos/owner/beta') return response(200, { default_branch: 'main', license: { spdx_id: 'MIT' } })
    if (url === 'https://api.github.com/repos/owner/beta/commits/main') return response(200, { sha: 'b'.repeat(40) })
    if (url === 'https://registry.npmjs.org/%40iconify-json%2Fph/latest') return response(200, { version: '1.2.2', license: 'MIT' })
    return response(404, {})
  }
  const mini = {
    sources: [
      { kind: 'github', id: 'alpha', name: 'Alpha', repo: 'owner/alpha', version: '1', ref: 'a'.repeat(40), license: 'MIT' },
      { kind: 'github', id: 'beta', name: 'Beta', repo: 'owner/beta', version: '1', ref: 'a'.repeat(40), license: 'MIT' },
    ],
    icons: [{
      kind: 'npm', sourceId: 'ph', upstreamRef: '@iconify-json/ph@1.2.2', package: '@iconify-json/ph',
      version: '1.2.2', licensePath: 'registry/core/shared/icons/licenses/ph.txt', license: 'MIT',
    }],
  }
  const snapshot = await collectLiveSnapshot(mini, { fetchImpl: mock, token: fakeToken, concurrency: 2 })
  assert.equal(snapshot.sources.alpha.status, 'fetch-error')
  assert.equal(snapshot.sources.beta.status, 'ok')
  assert.equal(snapshot.sources.beta.ref, 'b'.repeat(40))
  assert.equal(snapshot.icons.ph.version, '1.2.2')
  assert.ok(!JSON.stringify(snapshot).includes(fakeToken))
  assert.ok(DEFAULT_TIMEOUT_MS > 0 && DEFAULT_TIMEOUT_MS <= 15000)
})

test('workflow pins actions, minimizes permissions and forbids destructive writes', () => {
  const text = readFileSync(workflowPath, 'utf8')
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
  assert.match(text, /\[Upstream Monitor\] Scheduled review/)
  assert.match(text, /create_issue\s*==\s*true/)
  assert.doesNotMatch(text, /\bgit\s+push\b|\bgh\s+pr\s+create\b|contents:\s*write|pull-requests:\s*write|\brm\s+-rf\b|ci\.yml/)
})
