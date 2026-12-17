// Scheduled upstream monitoring CLI and pure report API. Never writes baseline files.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBaseline } from './upstream-baseline.mjs'
import { compareUpstream } from './upstream-compare.mjs'
import { collectLiveSnapshot, DEFAULT_TIMEOUT_MS } from './upstream-live.mjs'
import { renderJsonReport, renderMarkdownReport } from './upstream-report.mjs'
import { sanitizeText } from './upstream-security.mjs'

export { loadBaseline, compareUpstream, renderMarkdownReport, renderJsonReport }

const VALUE_OPTIONS = new Map([
  ['--offline-fixture', 'offlineFixture'],
  ['--out-md', 'outMd'],
  ['--out-json', 'outJson'],
])
const BOOLEAN_OPTIONS = new Map([
  ['--live', 'live'],
  ['--check-baseline', 'checkBaseline'],
])

function setBoolean(options, arg) {
  const key = BOOLEAN_OPTIONS.get(arg)
  if (options[key]) throw new Error('Duplicate option: ' + arg)
  options[key] = true
}

function parseArgs(argv) {
  const options = {}
  let index = 0
  while (index < argv.length) {
    const arg = argv[index]
    if (BOOLEAN_OPTIONS.has(arg)) {
      setBoolean(options, arg)
      index += 1
      continue
    }
    const key = VALUE_OPTIONS.get(arg)
    if (!key) throw new Error('Unknown argument')
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--') || !value.trim() || options[key] !== undefined) {
      throw new Error('Invalid value for option: ' + arg)
    }
    options[key] = value
    index += 2
  }
  return options
}

function assertMode(options) {
  const modes = [options.checkBaseline, options.live, options.offlineFixture !== undefined].filter(Boolean).length
  if (modes !== 1) throw new Error('Choose exactly one mode: --check-baseline, --offline-fixture or --live')
  if (options.checkBaseline && (options.outMd || options.outJson)) {
    throw new Error('--check-baseline does not write reports')
  }
}

function readFixture(path) {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(resolve(path), 'utf8'))
  } catch {
    throw new Error('Offline fixture could not be read or parsed')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Offline fixture must be a JSON object')
  }
  return parsed
}

function writeOutput(path, content) {
  try {
    mkdirSync(dirname(resolve(path)), { recursive: true })
    writeFileSync(resolve(path), content, 'utf8')
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'write-failed'
    throw new Error('Unable to write output file (' + code + ')')
  }
}

function checkBaseline() {
  const baseline = loadBaseline()
  const summary = { ok: true, sources: baseline.sources.length, iconPackages: baseline.icons.length }
  process.stdout.write(JSON.stringify(summary) + '\n')
}

function runScan(baseline, snapshot, options) {
  const result = compareUpstream(baseline, snapshot)
  const secrets = process.env.GITHUB_TOKEN ? [process.env.GITHUB_TOKEN] : []
  const markdown = renderMarkdownReport(result, secrets)
  if (options.outMd) writeOutput(options.outMd, markdown)
  if (options.outJson) writeOutput(options.outJson, renderJsonReport(result, secrets))
  process.stdout.write(markdown)
}

async function main(argv) {
  const options = parseArgs(argv)
  assertMode(options)
  if (options.checkBaseline) return checkBaseline()
  const baseline = loadBaseline()
  const snapshot = options.live
    ? await collectLiveSnapshot(baseline, { token: process.env.GITHUB_TOKEN, timeoutMs: DEFAULT_TIMEOUT_MS })
    : readFixture(options.offlineFixture)
  runScan(baseline, snapshot, options)
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invoked) {
  const secrets = process.env.GITHUB_TOKEN ? [process.env.GITHUB_TOKEN] : []
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write((sanitizeText(error, secrets) || 'Unexpected error') + '\n')
    process.exitCode = 1
  }
}
