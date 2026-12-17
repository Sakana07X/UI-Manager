// Offline scaffold CLI for knowledge extensions. No network access or downloads.
import { randomBytes } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { checkExtension } from './scaffold-check.mjs'
import { assertUnlinkedPath } from './scaffold-paths.mjs'
import {
  assertId, assertLicense, assertName, assertPublicPath, assertRef, assertRepo,
  catalogScenarios, fail, licenseTemplate, manifestTemplate, noticeTemplate,
} from './scaffold-spec.mjs'

const VALUE_FLAGS = new Set(['id', 'repo', 'ref', 'license', 'author', 'name', 'out-dir', 'check', 'evidence-dir', 'sync-inventory'])
const BOOLEAN_FLAGS = new Set(['dry-run'])

function splitOption(arg) {
  if (!arg.startsWith('--')) fail('Unexpected argument: ' + arg)
  const body = arg.slice(2)
  const equals = body.indexOf('=')
  if (equals < 0) return { key: body, inline: undefined }
  return { key: body.slice(0, equals), inline: body.slice(equals + 1) }
}

function nextValue(argv, index, key, inline) {
  if (BOOLEAN_FLAGS.has(key)) {
    if (inline !== undefined) fail('Option --' + key + ' takes no value')
    return [true, index]
  }
  if (!VALUE_FLAGS.has(key)) fail('Unknown option: --' + key)
  const value = inline === undefined ? argv[index + 1] : inline
  if (value === undefined || value.startsWith('--') || value.trim().length === 0) fail('Missing value for --' + key)
  return [value, inline === undefined ? index + 1 : index]
}

function parseArgs(argv) {
  const options = {}
  let index = 0
  while (index < argv.length) {
    const { key, inline } = splitOption(argv[index])
    if (Object.hasOwn(options, key)) fail('Duplicate option: --' + key)
    const [value, next] = nextValue(argv, index, key, inline)
    options[key] = value
    index = next + 1
  }
  return options
}

function validateGenerateOptions(options) {
  const allowed = new Set(['id', 'repo', 'ref', 'license', 'author', 'name', 'out-dir', 'dry-run', 'sync-inventory'])
  for (const key of Object.keys(options)) if (!allowed.has(key)) fail('Unexpected option: --' + key)
  for (const key of ['id', 'repo', 'ref', 'license', 'author', 'name']) {
    if (options[key] === undefined) fail('Missing required option --' + key)
  }
  return {
    id: assertId(options.id), repo: assertRepo(options.repo), ref: assertRef(options.ref),
    license: assertLicense(options.license), author: assertName(options.author, '--author'),
    name: assertName(options.name, '--name'),
  }
}

function assertOutDir(outDir) {
  const path = assertUnlinkedPath(outDir, '--out-dir')
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) fail('--out-dir must be a directory')
  return path
}

function renderFiles(input) {
  const scenario = [...catalogScenarios()].sort()[0]
  const manifest = manifestTemplate(input, scenario)
  return {
    'manifest.json': JSON.stringify(manifest, null, 2) + '\n',
    'NOTICE.md': noticeTemplate(input),
    'LICENSE.txt': licenseTemplate(input),
  }
}

function readInventory(inventoryPath) {
  const path = assertUnlinkedPath(inventoryPath, 'inventory')
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) fail('Inventory file not found: ' + inventoryPath)
  const raw = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  let entries
  try {
    entries = JSON.parse(raw)
  } catch {
    fail('Inventory is not valid JSON')
  }
  if (!Array.isArray(entries)) fail('Inventory must be a JSON array')
  const seen = new Set()
  for (const entry of entries) {
    assertPublicPath(entry, { existing: true })
    const key = entry.toLowerCase()
    if (seen.has(key)) fail('Inventory contains duplicate path: ' + key)
    seen.add(key)
  }
  return { path, entries, raw }
}

function mergeInventory(entries, additions) {
  const seen = new Map(entries.map(entry => [entry.toLowerCase(), entry]))
  const merged = [...entries]
  for (const addition of additions) {
    const key = addition.toLowerCase()
    const existing = seen.get(key)
    if (existing === addition) continue
    if (existing !== undefined) fail('Inventory path differs only by case: ' + addition)
    seen.set(key, addition)
    merged.push(addition)
  }
  merged.sort()
  return { merged, added: additions.filter(path => !entries.includes(path)) }
}

function planInventory(inventoryPath, target, names) {
  const inventory = readInventory(inventoryPath)
  const relDir = relative(process.cwd(), target).replaceAll('\\', '/')
  if (!relDir || relDir.startsWith('..') || relDir.startsWith('/') || /^[A-Za-z]:/.test(relDir)) {
    fail('Generated directory is outside the working directory; --sync-inventory requires a relative --out-dir')
  }
  const additions = names.map(name => assertPublicPath(relDir + '/' + name))
  const { merged, added } = mergeInventory(inventory.entries, additions)
  const content = JSON.stringify(merged, null, 2) + '\n'
  return { path: inventory.path, added, total: merged.length, content, changed: content !== inventory.raw }
}

function planGenerate(options) {
  const input = validateGenerateOptions(options)
  const outDir = assertOutDir(options['out-dir'] ?? 'packages/design-knowledge/extensions')
  const target = resolve(outDir, input.id)
  if (dirname(target) !== outDir) fail('Invalid --id')
  assertUnlinkedPath(target, 'extension directory')
  if (lstatSync(target, { throwIfNoEntry: false })) fail('Extension directory already exists: ' + input.id)
  const files = renderFiles(input)
  const names = Object.keys(files).sort()
  const inventory = options['sync-inventory'] ? planInventory(options['sync-inventory'], target, names) : null
  return { input, target, files, names, inventory }
}

function writeFiles(target, files, names) {
  for (const name of names) writeFileSync(join(target, name), files[name], { encoding: 'utf8', flag: 'wx' })
}

export function writeInventoryAtomic(path, content) {
  const temp = join(dirname(path), '.' + basename(path) + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp')
  let fd = null
  let created = false
  try {
    fd = openSync(temp, 'wx')
    created = true
    writeFileSync(fd, content, { encoding: 'utf8' })
    closeSync(fd)
    fd = null
    renameSync(temp, path)
    created = false
  } finally {
    if (fd !== null) closeSync(fd)
    if (created) rmSync(temp, { force: true })
  }
}

function removeIfEmpty(dir) {
  try {
    rmdirSync(dir)
  } catch {
    return
  }
}

function ensureParent(parent) {
  const created = []
  let current = parent
  while (!lstatSync(current, { throwIfNoEntry: false })) {
    created.push(current)
    const next = dirname(current)
    if (next === current) break
    current = next
  }
  mkdirSync(parent, { recursive: true })
  return created
}

export function writeGeneration(plan, dryRun) {
  if (dryRun) return
  const parent = dirname(plan.target)
  const createdParents = ensureParent(parent)
  let created = false
  try {
    mkdirSync(plan.target)
    created = true
    writeFiles(plan.target, plan.files, plan.names)
    if (plan.inventory?.changed) writeInventoryAtomic(plan.inventory.path, plan.inventory.content)
  } catch (error) {
    if (created) rmSync(plan.target, { recursive: true, force: true })
    for (const dir of createdParents) removeIfEmpty(dir)
    if (!created && error.code === 'EEXIST') fail('Extension directory already exists: ' + plan.input.id)
    throw error
  }
}

function runGenerate(options) {
  const plan = planGenerate(options)
  const dryRun = options['dry-run'] === true
  writeGeneration(plan, dryRun)
  const result = { ok: true, mode: 'generate', dryRun, id: plan.input.id, directory: plan.target, files: plan.names }
  if (plan.inventory) {
    const { path, added, total, changed } = plan.inventory
    result.inventory = { path, added, total, changed }
  }
  return result
}

function runCheck(options) {
  const allowed = new Set(['check', 'evidence-dir'])
  for (const key of Object.keys(options)) if (!allowed.has(key)) fail('Unexpected option with --check: --' + key)
  return checkExtension(options.check, options['evidence-dir'])
}

function main(argv) {
  const options = parseArgs(argv)
  if (options.check !== undefined) return runCheck(options)
  return runGenerate(options)
}

if (import.meta.main) {
  try {
    const result = main(process.argv.slice(2))
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2))
    process.exitCode = 1
  }
}
