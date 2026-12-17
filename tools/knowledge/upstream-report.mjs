// Sanitized Markdown and JSON reports for maintainer review.
import { sanitizeDocument, sanitizeText } from './upstream-security.mjs'

const REPORT_ORDER = ['license-drift', 'update-available', 'fetch-error', 'up-to-date']
const SUMMARY_ORDER = ['up-to-date', 'update-available', 'license-drift', 'fetch-error']

function field(value) {
  return sanitizeText(value ?? 'n/a')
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
    return `ref ${value.ref}, license ${value.license ?? 'UNKNOWN'}${branch}`
  }
  return `version ${value.version}, license ${value.license ?? 'UNKNOWN'}`
}

function entryLines(entry) {
  const lines = [`- **${field(entry.id)}** (\`${field(entry.kind)}\`) — ${field(entry.detail)}`]
  lines.push(`  - registered: ${field(formatRegistered(entry))}`)
  if (entry.upstream) lines.push(`  - upstream: ${field(formatUpstream(entry))}`)
  if (Array.isArray(entry.changes) && entry.changes.length) {
    lines.push(`  - changes: ${entry.changes.map(change => field(change)).join('; ')}`)
  }
  if (entry.error) lines.push(`  - error: ${field(entry.error)}`)
  return lines
}

function statusSection(status, rows) {
  const lines = [`## ${status} (${rows.length})`, '']
  if (!rows.length) return [...lines, '_None._', '']
  for (const entry of rows) lines.push(...entryLines(entry))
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

export function renderMarkdownReport(result) {
  const rows = Array.isArray(result?.results) ? result.results : []
  const lines = [
    '# Upstream Monitor Report', '',
    `- Mode: \`${field(result?.mode ?? 'unknown')}\``,
    `- Generated: ${field(result?.generatedAt ?? 'unknown')}`,
    `- Blocking license drift: ${result?.blocking ? 'yes' : 'no'}`, '',
    '## Summary', '',
    ...summaryLines(result), '',
    ...blockingLines(result),
  ]
  for (const status of REPORT_ORDER) {
    lines.push(...statusSection(status, rows.filter(row => row.status === status)))
  }
  lines.push(...checklistLines())
  return sanitizeDocument(lines.join('\n') + '\n')
}

function cleanValue(value) {
  if (typeof value === 'string') return sanitizeText(value)
  if (Array.isArray(value)) return value.map(cleanValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [sanitizeText(key), cleanValue(item)]))
  }
  return value
}

export function renderJsonReport(result) {
  const payload = {
    schemaVersion: 1,
    mode: result?.mode ?? 'unknown',
    generatedAt: result?.generatedAt ?? null,
    summary: result?.summary ?? {},
    blocking: Boolean(result?.blocking),
    needsReview: Boolean(result?.needsReview),
    results: Array.isArray(result?.results) ? result.results : [],
  }
  return JSON.stringify(cleanValue(payload), null, 2) + '\n'
}
