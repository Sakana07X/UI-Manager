// Live upstream inspection with strict host checks and per-source error isolation.
import {
  assertAllowedUrl, githubCommitUrl, githubRepoUrl, normalizeLicense, npmLatestUrl,
  sanitizeText, validateBranch, validatePackageName, validateRepo,
} from './upstream-security.mjs'

export const DEFAULT_TIMEOUT_MS = 12000
const MAX_RESPONSE_CHARS = 2 * 1024 * 1024
const SHA_PATTERN = /^[0-9a-f]{40}$/
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

function resolveTimeout(value) {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TIMEOUT_MS
  return Math.min(Math.floor(value), 15000)
}

function assertResponse(response) {
  if (!response || typeof response.status !== 'number') throw new Error('Invalid network response')
  if (response.redirected === true) throw new Error('Redirected response is not allowed')
  if (response.url) assertAllowedUrl(response.url)
  if (response.status !== 200) throw new Error('HTTP status ' + response.status)
}

async function parseJsonResponse(response, token) {
  const declared = Number(response.headers?.get?.('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_CHARS) throw new Error('Upstream response is too large')
  let text
  try {
    text = await response.text()
  } catch (error) {
    throw new Error(sanitizeText(error, [token]) || 'Unable to read upstream response')
  }
  if (typeof text !== 'string' || text.length > MAX_RESPONSE_CHARS) throw new Error('Upstream response is too large')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('Upstream returned invalid JSON')
  }
}

export async function fetchJson(url, options = {}) {
  const safeUrl = assertAllowedUrl(url)
  const host = new URL(safeUrl).hostname
  const token = typeof options.token === 'string' ? options.token.trim() : ''
  const timeoutMs = resolveTimeout(options.timeoutMs)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const headers = { Accept: 'application/json', 'User-Agent': 'ui-manager-upstream-monitor' }
  if (host === 'api.github.com' && token) headers.Authorization = 'Bearer ' + token
  let response
  try {
    response = await fetchImpl(safeUrl, {
      method: 'GET', headers, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    throw new Error(sanitizeText(error, [token]) || 'Network request failed')
  }
  assertResponse(response)
  return parseJsonResponse(response, token)
}

export function extractLicense(value) {
  let raw = value
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) raw = raw.spdx_id ?? raw.type ?? raw.key ?? null
  return normalizeLicense(raw)
}

export function extractVersion(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return VERSION_PATTERN.test(text) ? text : null
}

export async function fetchGitHubObservation(source, options = {}) {
  const { owner, name } = validateRepo(source.repo)
  const repo = owner + '/' + name
  const timeoutMs = resolveTimeout(options.timeoutMs)
  const deadline = Date.now() + timeoutMs
  const info = await fetchJson(githubRepoUrl(repo), { ...options, timeoutMs })
  const license = extractLicense(info?.license)
  let branch = null
  try {
    branch = validateBranch(info?.default_branch)
    const remaining = deadline - Date.now()
    if (remaining < 1) throw new Error('Upstream request timed out')
    const commit = await fetchJson(githubCommitUrl(repo, branch), { ...options, timeoutMs: remaining })
    const ref = commit?.sha
    if (typeof ref !== 'string' || !SHA_PATTERN.test(ref)) throw new Error('Upstream commit SHA is invalid')
    return { status: 'ok', defaultBranch: branch, ref, license }
  } catch (error) {
    const secrets = typeof options.token === 'string' ? [options.token] : []
    return {
      status: 'partial', license,
      ...(branch ? { defaultBranch: branch } : {}),
      error: sanitizeText(error, secrets) || 'Upstream commit request failed',
    }
  }
}

export async function fetchNpmObservation(icon, options = {}) {
  const name = validatePackageName(icon.package)
  const metadata = await fetchJson(npmLatestUrl(name), options)
  const license = extractLicense(metadata?.license)
  const version = extractVersion(metadata?.version)
  if (version) return { status: 'ok', version, license }
  const error = new Error('Upstream npm version is invalid')
  if (!license) throw error
  const secrets = typeof options.token === 'string' ? [options.token] : []
  return { status: 'partial', license, error: sanitizeText(error, secrets) || 'Upstream npm version is invalid' }
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length)
  let nextIndex = 0
  const run = async () => {
    while (nextIndex < items.length) {
      const current = nextIndex
      nextIndex += 1
      results[current] = await worker(items[current], current)
    }
  }
  const size = Math.max(1, Math.min(limit, items.length))
  await Promise.all(Array.from({ length: size }, () => run()))
  return results
}

function resolveConcurrency(value) {
  if (!Number.isInteger(value) || value <= 0) return 6
  return Math.min(value, 12)
}

function sanitizeObservation(observation, secrets) {
  const clean = { ...observation }
  for (const key of ['license', 'defaultBranch', 'version', 'error']) {
    if (typeof clean[key] === 'string') clean[key] = sanitizeText(clean[key], secrets)
  }
  return clean
}

export async function collectLiveSnapshot(baseline, options = {}) {
  const token = typeof options.token === 'string' ? options.token : ''
  const shared = { ...options, token }
  const safe = async (worker, item) => {
    try {
      return sanitizeObservation(await worker(item, shared), [token])
    } catch (error) {
      return { status: 'fetch-error', error: sanitizeText(error, [token]) || 'Upstream request failed' }
    }
  }
  const limit = resolveConcurrency(options.concurrency)
  const sources = await mapPool(baseline.sources, limit, item => safe(fetchGitHubObservation, item))
  const icons = await mapPool(baseline.icons, limit, item => safe(fetchNpmObservation, item))
  return {
    schemaVersion: 1,
    mode: 'live',
    capturedAt: new Date().toISOString(),
    sources: Object.fromEntries(baseline.sources.map((item, index) => [item.id, sources[index]])),
    icons: Object.fromEntries(baseline.icons.map((item, index) => [item.sourceId, icons[index]])),
  }
}
