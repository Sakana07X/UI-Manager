import assert from 'node:assert/strict'
import test from 'node:test'
import { compareUpstream, renderJsonReport, renderMarkdownReport } from '../../tools/knowledge/upstream-monitor.mjs'
import {
  assertAllowedUrl, githubCommitUrl, githubRepoUrl, normalizeLicense, npmLatestUrl, sanitizeText,
  validatePackageName, validateRepo,
} from '../../tools/knowledge/upstream-security.mjs'
import { collectLiveSnapshot, DEFAULT_TIMEOUT_MS, fetchJson } from '../../tools/knowledge/upstream-live.mjs'

const fakeToken = ['ghp', 'T'.repeat(24)].join('_')
const localPath = ['C:', 'Users', 'rowan', 'cache.txt'].join('\\')

function response(status, body) {
  return { status, url: '', headers: new Headers(), text: async () => JSON.stringify(body) }
}

function miniBaseline(license = 'MIT') {
  return {
    sources: [{
      kind: 'github', id: 'demo', name: 'Demo', repo: 'owner/demo', version: '1', ref: 'a'.repeat(40), license,
    }],
    icons: [],
  }
}

function iconBaseline(packageName, sourceId) {
  return {
    sources: [],
    icons: [{
      kind: 'npm', sourceId, upstreamRef: packageName + '@1.0.0', package: packageName, version: '1.0.0',
      licensePath: 'registry/core/shared/icons/licenses/' + sourceId + '.txt', license: 'MIT',
    }],
  }
}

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

test('partial GitHub observation preserves license drift as blocking', async () => {
  const baseline = miniBaseline('MIT')
  const mock = async url => {
    if (url === 'https://api.github.com/repos/owner/demo') {
      return response(200, { default_branch: 'main', license: { spdx_id: 'GPL-3.0' } })
    }
    if (url === 'https://api.github.com/repos/owner/demo/commits/main') return response(503, { message: 'busy' })
    return response(404, {})
  }
  const snapshot = await collectLiveSnapshot(baseline, { fetchImpl: mock, token: fakeToken })
  assert.equal(snapshot.sources.demo.status, 'partial')
  assert.equal(snapshot.sources.demo.license, 'gpl-3.0')
  assert.equal(snapshot.sources.demo.defaultBranch, 'main')
  assert.match(snapshot.sources.demo.error, /503/)
  const result = compareUpstream(baseline, snapshot)
  assert.equal(result.results[0].status, 'license-drift')
  assert.equal(result.blocking, true)
  assert.equal(result.results[0].upstream.license, 'gpl-3.0')
  assert.match(result.results[0].error, /503/)
  assert.match(renderMarkdownReport(result), /## license-drift \(1\)/)
  const partialNoDrift = compareUpstream(baseline, {
    sources: { demo: { status: 'partial', license: 'MIT', error: 'HTTP status 503' } },
  })
  assert.equal(partialNoDrift.results[0].status, 'fetch-error')
  assert.equal(partialNoDrift.blocking, false)
  assert.equal(partialNoDrift.needsReview, true)
})

test('npm partial observations preserve license drift when version is missing or invalid', async () => {
  const baseline = {
    sources: [],
    icons: [
      ...iconBaseline('@iconify-json/a', 'missing-version').icons,
      ...iconBaseline('@iconify-json/b', 'invalid-version').icons,
    ],
  }
  const mock = async url => {
    if (url.endsWith('/%40iconify-json%2Fa/latest')) return response(200, { license: 'GPL-3.0-only' })
    if (url.endsWith('/%40iconify-json%2Fb/latest')) return response(200, { version: 'bad', license: 'GPL-3.0-only' })
    return response(404, {})
  }
  const snapshot = await collectLiveSnapshot(baseline, { fetchImpl: mock, token: fakeToken })
  assert.equal(snapshot.icons['missing-version'].status, 'partial')
  assert.equal(snapshot.icons['missing-version'].license, 'gpl-3.0-only')
  assert.match(snapshot.icons['missing-version'].error, /version/i)
  assert.equal(snapshot.icons['invalid-version'].status, 'partial')
  const result = compareUpstream(baseline, snapshot)
  assert.equal(result.results[0].status, 'license-drift')
  assert.equal(result.results[1].status, 'license-drift')
  assert.match(result.results[0].error, /version/i)
  assert.equal(result.blocking, true)
  assert.match(renderMarkdownReport(result), /## license-drift \(2\)/)
})

test('mixed-case opaque token in license is redacted across the whole chain', async () => {
  const mixed = 'AbCdEfGhIjKlMnOpQrStUvWx'
  const baseline = iconBaseline('@iconify-json/demo', 'demo')
  const mock = async () => response(200, { version: '1.0.0', license: mixed })
  const snapshot = await collectLiveSnapshot(baseline, { fetchImpl: mock, token: mixed })
  assert.equal(sanitizeText(mixed.toLowerCase(), [mixed]), '[redacted]')
  const snapshotText = JSON.stringify(snapshot)
  assert.ok(!snapshotText.includes(mixed) && !snapshotText.includes(mixed.toLowerCase()))
  assert.equal(snapshot.icons.demo.license, '[redacted]')
  const result = compareUpstream(baseline, snapshot)
  assert.equal(result.results[0].status, 'license-drift')
  assert.equal(result.blocking, true)
  const outputs = [
    JSON.stringify(result), renderMarkdownReport(result, [mixed]), renderJsonReport(result, [mixed]),
    renderMarkdownReport(result), renderJsonReport(result),
  ]
  for (const text of outputs) {
    assert.ok(!text.includes(mixed) && !text.includes(mixed.toLowerCase()))
  }
})

test('observations require explicit ok status and surface fetch failures', () => {
  const baseline = miniBaseline('MIT')
  const missing = compareUpstream(baseline, {
    sources: { demo: { ref: 'a'.repeat(40), license: 'MIT', defaultBranch: 'main' } },
  })
  assert.equal(missing.results[0].status, 'fetch-error')
  assert.equal(missing.degraded, true)
  assert.equal(missing.needsReview, true)
  assert.equal(missing.blocking, false)
  const allFailed = compareUpstream(baseline, {})
  assert.equal(allFailed.summary['fetch-error'], 1)
  assert.equal(allFailed.needsReview, true)
  assert.equal(allFailed.blocking, false)
  const markdown = renderMarkdownReport(allFailed)
  assert.match(markdown, /## Verification warnings/)
  assert.match(markdown, /## fetch-error \(1\)/)
  const parsed = JSON.parse(renderJsonReport(allFailed))
  assert.equal(parsed.degraded, true)
  assert.equal(parsed.needsReview, true)
  assert.equal(parsed.blocking, false)
})

test('SPDX comparisons ignore case and unknown licenses fail closed', () => {
  assert.equal(normalizeLicense(' MIT '), 'mit')
  assert.equal(normalizeLicense('mit'), 'mit')
  assert.equal(normalizeLicense('Apache-2.0'), 'apache-2.0')
  assert.equal(normalizeLicense('MIT OR Apache-2.0'), 'mit or apache-2.0')
  for (const bad of ['', '  ', 'NOASSERTION', 'unknown', 'not a license!', '[MIT](x)', 'MIT<script>', null, 42]) {
    assert.equal(normalizeLicense(bad), null)
  }
  const baseline = miniBaseline('MIT')
  const snapshot = { sources: { demo: { status: 'ok', ref: 'a'.repeat(40), license: 'mit', defaultBranch: 'main' } } }
  assert.equal(compareUpstream(baseline, snapshot).results[0].status, 'up-to-date')
  const noassertion = { sources: { demo: { ...snapshot.sources.demo, license: 'NOASSERTION' } } }
  assert.equal(compareUpstream(baseline, noassertion).results[0].status, 'license-drift')
  const icons = {
    sources: [],
    icons: [{
      kind: 'npm', sourceId: 'demo', upstreamRef: '@iconify-json/demo@1.0.0', package: '@iconify-json/demo',
      version: '1.0.0', licensePath: 'registry/core/shared/icons/licenses/demo.txt', license: null,
    }],
  }
  const iconSnapshot = { icons: { demo: { status: 'ok', version: '1.0.0', license: 'MIT' } } }
  const iconResult = compareUpstream(icons, iconSnapshot)
  assert.equal(iconResult.results[0].status, 'license-drift')
  assert.equal(iconResult.blocking, true)
})

test('reports redact the real token value across success fields', () => {
  const token = 'opaque' + 'S'.repeat(24)
  const result = {
    mode: 'live', generatedAt: '2026-01-05T03:00:00.000Z', blocking: false, degraded: false, needsReview: true,
    summary: { total: 1, 'up-to-date': 1, 'update-available': 0, 'license-drift': 0, 'fetch-error': 0 },
    results: [{
      id: 'demo', kind: 'github', name: 'demo', status: 'up-to-date', detail: 'ok',
      registered: { version: '1', ref: 'a'.repeat(40), license: 'MIT' },
      upstream: { ref: 'a'.repeat(40), license: token, defaultBranch: 'main-' + token },
      changes: ['branch: ' + token],
    }],
  }
  const markdown = renderMarkdownReport(result, [token])
  const json = renderJsonReport(result, [token])
  assert.ok(!markdown.includes(token) && !json.includes(token))
  assert.ok(!markdown.includes('opaque') && !json.includes('opaque'))
  const parsed = JSON.parse(json)
  assert.equal(parsed.results[0].upstream.license, '[redacted]')
  assert.ok(parsed.results[0].upstream.defaultBranch.includes('[redacted]'))
  assert.ok(parsed.results[0].changes[0].includes('[redacted]'))
})

test('Markdown report escapes upstream controlled special characters', () => {
  const hostile = '[evil](https://x.test) <img src=x onerror=1> *bold* _under_ `code`'
  const result = {
    mode: 'fixture', generatedAt: '2026-01-05T03:00:00.000Z', blocking: false, degraded: false, needsReview: true,
    summary: { total: 2, 'up-to-date': 0, 'update-available': 1, 'license-drift': 0, 'fetch-error': 1 },
    results: [
      {
        id: 'demo', kind: 'github', name: 'demo', status: 'update-available', detail: 'ok',
        registered: { version: '1', ref: 'a'.repeat(40), license: 'MIT' },
        upstream: { ref: 'b'.repeat(40), license: 'MIT', defaultBranch: hostile },
        changes: ['commit: ' + hostile],
      },
      {
        id: 'broken', kind: 'github', name: 'broken', status: 'fetch-error', detail: 'failed',
        registered: { version: '1', ref: 'a'.repeat(40), license: 'MIT' }, upstream: null, changes: [], error: hostile,
      },
    ],
  }
  const markdown = renderMarkdownReport(result)
  assert.ok(!markdown.includes('<img') && !markdown.includes('](https://x.test)'))
  assert.ok(markdown.includes('&lt;img src=x onerror=1&gt;'))
  assert.ok(markdown.includes('\\[evil\\]\\(https://x.test\\)'))
  assert.ok(markdown.includes('\\*bold\\*') && markdown.includes('\\_under\\_') && markdown.includes('\\`code\\`'))
  assert.ok(markdown.includes('  - error: \\[evil\\]'))
  const json = JSON.parse(renderJsonReport(result))
  assert.equal(json.results[0].upstream.defaultBranch, hostile)
})
