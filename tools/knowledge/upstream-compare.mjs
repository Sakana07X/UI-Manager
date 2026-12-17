// Pure classification of baseline pins against an offline or live snapshot.
import { normalizeLicense, sanitizeText } from './upstream-security.mjs'

const STATUSES = ['up-to-date', 'update-available', 'license-drift', 'fetch-error']
const SHA_PATTERN = /^[0-9a-f]{40}$/

function isObservation(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function licenseState(registeredValue, upstreamValue) {
  const registered = normalizeLicense(registeredValue)
  const upstream = normalizeLicense(upstreamValue)
  return { registered, upstream, drift: !registered || !upstream || registered !== upstream }
}

function licenseChange(registeredValue, state) {
  return `license: ${registeredValue ?? 'UNKNOWN'} -> ${state.upstream ?? 'UNKNOWN'}`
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

function githubDriftResult(source, observation, state) {
  const upstream = { license: state.upstream }
  if (typeof observation.ref === 'string' && SHA_PATTERN.test(observation.ref)) upstream.ref = observation.ref
  if (typeof observation.defaultBranch === 'string') upstream.defaultBranch = observation.defaultBranch
  const failed = observation.status !== 'ok' || Boolean(observation.error)
  const error = failed ? sanitizeText(observation.error ?? 'Partial upstream observation') : null
  const detail = failed ? 'Upstream SPDX license differs from the registered license; full verification failed'
    : 'Upstream SPDX license differs from the registered license'
  return {
    id: source.id, kind: 'github', name: source.name, status: 'license-drift',
    registered: registeredFor(source, 'github'), upstream, changes: [licenseChange(source.license, state)],
    detail, ...(error ? { error } : {}),
  }
}

function compareGithub(source, observation) {
  if (!isObservation(observation)) {
    return failedResult(source, 'github', source.id, source.name, 'No upstream observation')
  }
  const state = licenseState(source.license, observation.license)
  const hasLicense = Object.hasOwn(observation, 'license')
  if (observation.status !== 'ok') {
    if (hasLicense && state.drift) return githubDriftResult(source, observation, state)
    return failedResult(source, 'github', source.id, source.name, observation.error ?? 'Upstream fetch failed')
  }
  if (observation.error) {
    if (state.drift) return githubDriftResult(source, observation, state)
    return failedResult(source, 'github', source.id, source.name, observation.error)
  }
  const ref = typeof observation.ref === 'string' ? observation.ref.trim() : ''
  if (!SHA_PATTERN.test(ref)) {
    if (state.drift) return githubDriftResult(source, observation, state)
    return failedResult(source, 'github', source.id, source.name, 'Invalid upstream commit SHA')
  }
  if (state.drift) return githubDriftResult(source, observation, state)
  const moved = ref !== source.ref
  const changes = moved ? [`commit: ${source.ref} -> ${ref}`] : []
  const status = moved ? 'update-available' : 'up-to-date'
  const detail = moved ? 'Default branch moved to a new commit' : 'Pinned commit matches upstream default branch'
  const upstream = { ref, license: state.upstream }
  if (typeof observation.defaultBranch === 'string') upstream.defaultBranch = observation.defaultBranch
  return {
    id: source.id, kind: 'github', name: source.name, status,
    registered: registeredFor(source, 'github'), upstream, changes, detail,
  }
}

function iconDriftResult(icon, observation, state) {
  const upstream = { license: state.upstream }
  const version = typeof observation.version === 'string' ? observation.version.trim() : ''
  if (version && version.length <= 100) upstream.version = version
  const failed = observation.status !== 'ok' || Boolean(observation.error)
  const error = failed ? sanitizeText(observation.error ?? 'Partial upstream observation') : null
  const changes = [licenseChange(icon.license, state)]
  if (version && version !== icon.version) changes.push(`version: ${icon.version} -> ${version}`)
  const detail = failed ? 'Upstream package license differs from the registered license; verification failed'
    : 'Upstream package license differs from the registered license'
  return {
    id: icon.sourceId, kind: 'npm', name: icon.sourceId, status: 'license-drift',
    registered: registeredFor(icon, 'npm'), upstream, changes, detail,
    ...(error ? { error } : {}),
  }
}

function compareIcon(icon, observation) {
  if (!isObservation(observation)) {
    return failedResult(icon, 'npm', icon.sourceId, icon.sourceId, 'No upstream observation')
  }
  const state = licenseState(icon.license, observation.license)
  const hasLicense = Object.hasOwn(observation, 'license')
  if (observation.status !== 'ok') {
    if (hasLicense && state.drift) return iconDriftResult(icon, observation, state)
    return failedResult(icon, 'npm', icon.sourceId, icon.sourceId, observation.error ?? 'Upstream fetch failed')
  }
  if (observation.error) {
    if (state.drift) return iconDriftResult(icon, observation, state)
    return failedResult(icon, 'npm', icon.sourceId, icon.sourceId, observation.error)
  }
  const version = typeof observation.version === 'string' ? observation.version.trim() : ''
  if (!version || version.length > 100) {
    if (state.drift) return iconDriftResult(icon, observation, state)
    return failedResult(icon, 'npm', icon.sourceId, icon.sourceId, 'Invalid upstream npm version')
  }
  if (state.drift) return iconDriftResult(icon, observation, state)
  const moved = version !== icon.version
  const changes = moved ? [`version: ${icon.version} -> ${version}`] : []
  const status = moved ? 'update-available' : 'up-to-date'
  const detail = moved ? 'New npm version is available' : 'Pinned npm version matches upstream'
  return {
    id: icon.sourceId, kind: 'npm', name: icon.sourceId, status,
    registered: registeredFor(icon, 'npm'), upstream: { version, license: state.upstream }, changes, detail,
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
  const fetchErrors = summary['fetch-error']
  return {
    schemaVersion: 1,
    mode: typeof snap.mode === 'string' ? snap.mode : 'snapshot',
    generatedAt: snapshotTime(snap),
    summary,
    blocking: summary['license-drift'] > 0,
    degraded: fetchErrors > 0,
    needsReview: summary['license-drift'] > 0 || summary['update-available'] > 0 || fetchErrors > 0,
    results,
  }
}
