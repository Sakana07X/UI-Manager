// Sanitized Markdown and JSON reports for maintainer review.
import { sanitizeDocument, sanitizeText } from './upstream-security.mjs'

const REPORT_ORDER = ['license-drift', 'update-available', 'fetch-error', 'up-to-date']
const SUMMARY_ORDER = ['up-to-date', 'update-available', 'license-drift', 'fetch-error']

function escapeMarkdown(text) {
  return text.replace(/\\/g, '\\\\').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/([`*_[\]()|])/g, '\\$1')
}

function field(value, secrets = []) {
  return escapeMarkdown(sanitizeText(value ?? 'n/a', secrets))
}

function summaryLines(result) {
  const summary = result?.summary ?? {}
  const lines = ['| Status | Count |', '| --- | ---: |']
  for (const status of SUMMARY_ORDER) lines.push(`| \`${status}\` | ${Number(summary[status] ?? 0)} |`)
  lines.push(`| **Total** | **${Number(summary.total ?? 0)}** |`)
  return lines
}

function blockingLines(result) {
  const count = Number(result?.summary?.['license-drift'] ?? 0)
  if (!count) return []
  return [
    '## Blocking notices', '',
    `> **BLOCKING:** ${count} upstream license change(s) require maintainer review before any sync.`,
    '> Do not synchronize until the license terms and attribution have been approved.', '',
  ]
}

function warningLines(result) {
  const count = Number(result?.summary?.['fetch-error'] ?? 0)
  if (!count) return []
  return [
    '## Verification warnings', '',
    `> **WARNING:** ${count} upstream check(s) failed or were incomplete; results may be partial.`,
    '> Do not treat missing upstream data as an up-to-date result.', '',
  ]
}

function formatRegistered(entry) {
  const value = entry?.registered ?? {}
  if (entry?.kind === 'github') {
    return `version ${value.version}, ref ${value.ref}, license ${value.license}`
  }
  return `version ${value.version}, upstreamRef ${value.upstreamRef}, license ${value.license}, licensePath ${value.licensePath}`
}

function formatUpstream(entry) {
  const value = entry?.upstream ?? {}
  if (entry?.kind === 'github') {
    const branch = value.defaultBranch ? `, branch ${value.defaultBranch}` : ''
    return `ref ${value.ref ?? 'UNKNOWN'}, license ${value.license ?? 'UNKNOWN'}${branch}`
  }
  return `version ${value.version ?? 'UNKNOWN'}, license ${value.license ?? 'UNKNOWN'}`
}

function entryLines(entry, secrets) {
  const lines = [`- **${field(entry.id, secrets)}** (\`${field(entry.kind, secrets)}\`) — ${field(entry.detail, secrets)}`]
  lines.push(`  - registered: ${field(formatRegistered(entry), secrets)}`)
  if (entry.upstream) lines.push(`  - upstream: ${field(formatUpstream(entry), secrets)}`)
  if (Array.isArray(entry.changes) && entry.changes.length) {
    lines.push(`  - changes: ${entry.changes.map(change => field(change, secrets)).join('; ')}`)
  }
  if (entry.error) lines.push(`  - error: ${field(entry.error, secrets)}`)
  return lines
}

function statusSection(status, rows, secrets) {
  const lines = [`## ${status} (${rows.length})`, '']
  if (!rows.length) return [...lines, '_None._', '']
  for (const entry of rows) lines.push(...entryLines(entry, secrets))
  lines.push('')
  return lines
}

function checklistLines() {
  return [
    '## Maintainer review checklist', '',
    '- [ ] Confirm every `license-drift` item against upstream license evidence before syncing.',
    '- [ ] Inspect upstream diffs for each `update-available` item; never merge automated changes.',
    '- [ ] Run `knowledge:scaffold --check` via `npm run knowledge:scaffold -- --check packages/design-knowledge/extensions/<id>` for each touched extension.',
    '- [ ] Run offline sync validation with `npm run test:sync` and `npm run test:knowledge`.',
    '- [ ] Re-run `npm run check:checkout -- --inventory` after any manual baseline update.',
    '- [ ] Keep reports free of local paths, environment values and credentials.',
    '',
  ]
}

export function renderMarkdownReport(result, secrets = []) {
  const rows = Array.isArray(result?.results) ? result.results : []
  const lines = [
    '# Upstream Monitor Report', '',
    `- Mode: \`${field(result?.mode ?? 'unknown', secrets)}\``,
    `- Generated: ${field(result?.generatedAt ?? 'unknown', secrets)}`,
    `- Blocking license drift: ${result?.blocking ? 'yes' : 'no'}`, '',
    '## Summary', '',
    ...summaryLines(result), '',
    ...blockingLines(result),
    ...warningLines(result),
  ]
  for (const status of REPORT_ORDER) {
    lines.push(...statusSection(status, rows.filter(row => row.status === status), secrets))
  }
  lines.push(...checklistLines())
  return sanitizeDocument(lines.join('\n') + '\n', secrets)
}

function cleanValue(value, secrets = []) {
  if (typeof value === 'string') return sanitizeText(value, secrets)
  if (Array.isArray(value)) return value.map(item => cleanValue(item, secrets))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      sanitizeText(key, secrets), cleanValue(item, secrets),
    ]))
  }
  return value
}

export function renderJsonReport(result, secrets = []) {
  const payload = {
    schemaVersion: 1,
    mode: result?.mode ?? 'unknown',
    generatedAt: result?.generatedAt ?? null,
    summary: result?.summary ?? {},
    blocking: Boolean(result?.blocking),
    degraded: Boolean(result?.degraded),
    needsReview: Boolean(result?.needsReview),
    results: Array.isArray(result?.results) ? result.results : [],
  }
  const text = JSON.stringify(cleanValue(payload, secrets), null, 2) + '\n'
  return sanitizeDocument(text, secrets)
}
