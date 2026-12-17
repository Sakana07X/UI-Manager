// Pure classification of baseline pins against an offline or live snapshot.
import { normalizeLicense, sanitizeText } from './upstream-security.mjs'

const STATUSES = ['up-to-date', 'update-available', 'license-drift', 'fetch-error']
const SHA_PATTERN = /^[0-9a-f]{40}$/

function observationFailure(observation) {
  if (!observation || typeof observation !== 'object' || Array.isArray(observation)) return 'No upstream observation'
  if (observation.status !== undefined && observation.status !== 'ok') {
    return sanitizeText(observation.error ?? 'Upstream fetch failed')
  }
  if (observation.error) return sanitizeText(observation.error)
  return null
}

function registeredFor(item, kind) {
  if (kind === 'github') return { version: item.version, ref: item.ref, license: item.license }
  return {
    version: item.version, upstreamRef: item.upstreamRef, license: item.license ?? null, licensePath: item.licensePath,
  }
}

function failedResult(item, kind, id, name, error) {
  return {
    id, kind, name,
    status: 'fetch-error',
    registered: registeredFor(item, kind),
    upstream: null,
    changes: [],
    detail: 'Upstream could not be verified',
    error: sanitizeText(error) || 'Upstream fetch failed',
  }
}

function compareGithub(source, observation) {
  const failure = observationFailure(observation)
  if (failure) return failedResult(source, 'github', source.id, source.name, failure)
  const ref = typeof observation.ref === 'string' ? observation.ref.trim() : ''
  if (!SHA_PATTERN.test(ref)) return failedResult(source, 'github', source.id, source.name, 'Invalid upstream commit SHA')
  const license = normalizeLicense(observation.license)
  const drift = license !== source.license
  const moved = ref !== source.ref
  const changes = []
  if (drift) changes.push(`license: ${source.license} -> ${license ?? 'UNKNOWN'}`)
  if (moved) changes.push(`commit: ${source.ref} -> ${ref}`)
  const status = drift ? 'license-drift' : moved ? 'update-available' : 'up-to-date'
  const detail = drift ? 'Upstream SPDX license differs from the registered license'
    : moved ? 'Default branch moved to a new commit' : 'Pinned commit matches upstream default branch'
  const upstream = { ref, license }
  if (typeof observation.defaultBranch === 'string') upstream.defaultBranch = observation.defaultBranch
  return {
    id: source.id, kind: 'github', name: source.name, status,
    registered: registeredFor(source, 'github'), upstream, changes, detail,
  }
}

function compareIcon(icon, observation) {
  const failure = observationFailure(observation)
  if (failure) return failedResult(icon, 'npm', icon.sourceId, icon.sourceId, failure)
  const version = typeof observation.version === 'string' ? observation.version.trim() : ''
  if (!version || version.length > 100) {
    return failedResult(icon, 'npm', icon.sourceId, icon.sourceId, 'Invalid upstream npm version')
  }
  const license = normalizeLicense(observation.license)
  const registeredLicense = icon.license ?? null
  const drift = Boolean(registeredLicense) && license !== registeredLicense
  const moved = version !== icon.version
  const changes = []
  if (drift) changes.push(`license: ${registeredLicense} -> ${license ?? 'UNKNOWN'}`)
  if (moved) changes.push(`version: ${icon.version} -> ${version}`)
  const status = drift ? 'license-drift' : moved ? 'update-available' : 'up-to-date'
  const detail = drift ? 'Upstream package license differs from the registered license'
    : moved ? 'New npm version is available' : 'Pinned npm version matches upstream'
  return {
    id: icon.sourceId, kind: 'npm', name: icon.sourceId, status,
    registered: registeredFor(icon, 'npm'), upstream: { version, license }, changes, detail,
  }
}

function snapshotTime(snapshot) {
  for (const value of [snapshot.capturedAt, snapshot.generatedAt]) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return 'unspecified'
}

export function compareUpstream(baseline, snapshot = {}) {
  if (!baseline || !Array.isArray(baseline.sources) || !Array.isArray(baseline.icons)) {
    throw new Error('Invalid baseline')
  }
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : {}
  const results = [
    ...baseline.sources.map(item => compareGithub(item, snap.sources?.[item.id])),
    ...baseline.icons.map(item => compareIcon(item, snap.icons?.[item.sourceId])),
  ]
  const summary = { total: results.length }
  for (const status of STATUSES) summary[status] = results.filter(row => row.status === status).length
  return {
    schemaVersion: 1,
    mode: typeof snap.mode === 'string' ? snap.mode : 'snapshot',
    generatedAt: snapshotTime(snap),
    summary,
    blocking: summary['license-drift'] > 0,
    needsReview: summary['license-drift'] > 0 || summary['update-available'] > 0,
    results,
  }
}
