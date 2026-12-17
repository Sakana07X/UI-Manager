// Offline verification for scaffolded knowledge extensions.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { assertEvidencePath, assertLinkedFreePath, assertUnlinkedPath } from './scaffold-paths.mjs'
import { validateRegisteredSource } from './scaffold-registry.mjs'
import {
  KINDS, LICENSES, PLACEHOLDER_MARKER, assertId, assertKeys, assertLine, assertPath,
  assertSafeContent, assertTranslated, catalogScenarios, fail,
} from './scaffold-spec.mjs'

function readRegularFile(path, label, evidenceRoot) {
  const target = evidenceRoot ? assertEvidencePath(path, evidenceRoot, label) : assertUnlinkedPath(path, label)
  const stat = lstatSync(target, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) fail(label + ': expected a regular file')
  if (stat.size === 0 || stat.size > 4 * 1024 * 1024) fail(label + ': file size is out of range')
  return readFileSync(target)
}

function listTopLevel(root) {
  const entries = readdirSync(root, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile()) fail('Unexpected entry in extension directory: ' + entry.name)
  }
  return entries.map(entry => entry.name).sort()
}

function readManifest(path) {
  const bytes = readRegularFile(path, 'manifest.json')
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    fail('manifest.json is not valid UTF-8 JSON')
  }
}

function validateSourceUrl(url) {
  const match = typeof url === 'string' ? /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(url) : null
  if (!match || [match[1], match[2]].some(part => part === '.' || part === '..')) {
    fail('manifest.source.url must be https://github.com/<owner>/<repo>')
  }
  return url
}

function validateRevision(source) {
  if (typeof source.ref !== 'string' || !/^[0-9a-f]{40}$/.test(source.ref)) {
    fail('manifest.source.ref must be a 40-character lowercase hex revision')
  }
  if (typeof source.version !== 'string' || !/^(?:[a-f0-9]{12}|v?\d+\.\d+\.\d+)$/.test(source.version)) {
    fail('manifest.source.version is invalid')
  }
  if (source.version.length === 12 && source.version !== source.ref.slice(0, 12)) {
    fail('manifest.source.version must match the revision prefix')
  }
}

function validateHeader(data, id) {
  assertKeys(data, ['schemaVersion', 'source', 'author', 'licensePath', 'files', 'entries'], 'manifest', ['noticePath'])
  if (data.schemaVersion !== 1) fail('manifest.schemaVersion must be 1')
  const source = data.source
  assertKeys(source, ['id', 'name', 'url', 'version', 'ref', 'license', 'coverage'], 'manifest.source')
  if (source.id !== id) fail('manifest.source.id must match the directory name')
  assertLine(source.name, 'manifest.source.name')
  const url = validateSourceUrl(source.url)
  validateRevision(source)
  if (!LICENSES.includes(source.license)) fail('manifest.source.license is not allowed')
  assertLine(data.author, 'manifest.author')
  assertTranslated(source.coverage, 'manifest.source.coverage')
  assertPath(data.licensePath, 'manifest.licensePath')
  if (data.noticePath !== undefined) assertPath(data.noticePath, 'manifest.noticePath')
  return { source, url }
}

function validateManifestFiles(files) {
  if (!Array.isArray(files) || files.length === 0) fail('manifest.files must be a non-empty array')
  const seen = new Set()
  for (const file of files) {
    assertKeys(file, ['path', 'sha256'], 'manifest.files[]')
    assertPath(file.path, 'manifest.files[].path')
    if (typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) {
      fail('manifest.files[].sha256 must be 64 lowercase hex characters')
    }
    if (seen.has(file.path)) fail('Duplicate evidence path: ' + file.path)
    seen.add(file.path)
  }
  return files
}

function validateEntryUrl(entry, context) {
  const prefix = context.url + '/blob/' + context.ref + '/'
  if (typeof entry.url !== 'string' || !entry.url.startsWith(prefix)) fail('Unpinned entry locator: ' + entry.id)
  const match = /^([^#]+)#L([1-9][0-9]*)(?:-L([1-9][0-9]*))?$/.exec(entry.url.slice(prefix.length))
  if (!match) fail('Invalid entry line locator: ' + entry.id)
  const path = match[1]
  const start = Number(match[2])
  const end = Number(match[3] || match[2])
  if (!context.paths.has(path)) fail('Unknown evidence path in entry: ' + path)
  if (start > end || end > context.paths.get(path)) fail('Entry line range exceeds evidence: ' + entry.id)
}

function validateEntryTags(entry, context) {
  if (!Array.isArray(entry.tags) || entry.tags.length === 0) fail('Entry tags must be non-empty: ' + entry.id)
  entry.tags.forEach((tag, index) => assertLine(tag, 'entry.tags[' + index + ']'))
  if (!Array.isArray(entry.appliesTo) || !entry.appliesTo.every(id => context.scenarios.has(id))) {
    fail('Unknown scenario in ' + entry.id)
  }
}

function validateGeometry(entry) {
  if (!Array.isArray(entry.geometry) || entry.geometry.length !== entry.sections?.length) {
    fail('Entry geometry must match sections: ' + entry.id)
  }
  for (const box of entry.geometry) {
    assertKeys(box, ['key', 'cols', 'rows'], 'entry.geometry[]')
    assertLine(box.key, 'entry.geometry[].key')
    if ([box.cols, box.rows].some(value => !Number.isInteger(value) || value < 1 || value > 12)) {
      fail('Entry geometry bounds are invalid: ' + entry.id)
    }
  }
}

function validateTiming(entry) {
  if (entry.kind !== 'motion') fail('Entry timing requires a motion entry: ' + entry.id)
  assertKeys(entry.timing, ['trigger', 'duration', 'easing'], 'entry.timing')
  Object.values(entry.timing).forEach((value, index) => assertLine(value, 'entry.timing[' + index + ']'))
}

function validateEntryExtras(entry) {
  if (entry.sections !== undefined) {
    const layout = entry.kind === 'layout' && Array.isArray(entry.sections) && entry.sections.length > 0
    if (!layout) fail('Entry sections require a non-empty layout entry: ' + entry.id)
    entry.sections.forEach((section, index) => assertTranslated(section, 'entry.sections[' + index + ']'))
  }
  if (entry.geometry !== undefined) validateGeometry(entry)
  if (entry.timing !== undefined) validateTiming(entry)
}

function validateEntry(entry, context, ids) {
  const required = ['id', 'sourceId', 'kind', 'topicId', 'sourceCategory', 'sourceCategoryLabel', 'sourceKey',
    'url', 'title', 'when', 'recommendation', 'counterexample', 'tags', 'appliesTo']
  assertKeys(entry, required, 'entry', ['sections', 'timing', 'geometry'])
  if (typeof entry.id !== 'string' || !/^[a-z][a-z0-9-]{1,95}$/.test(entry.id)) fail('Invalid entry id')
  if (ids.has(entry.id)) fail('Duplicate entry id: ' + entry.id)
  ids.add(entry.id)
  if (entry.sourceId !== context.id) fail('Entry sourceId mismatch: ' + entry.id)
  if (typeof entry.kind !== 'string' || !Object.hasOwn(KINDS, entry.kind) || entry.topicId !== entry.kind) {
    fail('Unexpected entry category: ' + entry.id)
  }
  for (const key of ['sourceCategoryLabel', 'title', 'when', 'recommendation', 'counterexample']) {
    assertTranslated(entry[key], 'entry.' + key)
  }
  assertLine(entry.sourceCategory, 'entry.sourceCategory')
  assertLine(entry.sourceKey, 'entry.sourceKey')
  validateEntryUrl(entry, context)
  validateEntryTags(entry, context)
  validateEntryExtras(entry)
}

function validateEntries(entries, context) {
  if (!Array.isArray(entries) || entries.length === 0) fail('manifest.entries must be a non-empty array')
  const ids = new Set()
  for (const entry of entries) validateEntry(entry, context, ids)
  return entries.length
}

function listEvidenceFiles(root) {
  const found = []
  for (const raw of readdirSync(root, { recursive: true })) {
    const name = String(raw).replaceAll('\\', '/')
    const full = join(root, String(raw))
    assertEvidencePath(full, root, 'evidence path')
    const stat = lstatSync(full)
    if (stat.isDirectory()) continue
    if (stat.isSymbolicLink() || !stat.isFile()) fail('Evidence directory contains a non-regular file: ' + name)
    found.push(name)
  }
  return found.sort()
}

function verifyEvidence(evidenceDir, data) {
  const root = assertLinkedFreePath(evidenceDir, 'evidence directory')
  const stat = lstatSync(root, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) fail('Evidence directory not found: ' + evidenceDir)
  const actual = listEvidenceFiles(root)
  const notices = data.noticePath ? [data.noticePath] : []
  const expected = [...new Set([...data.files.map(file => file.path), data.licensePath, ...notices])].sort()
  if (actual.length !== expected.length || actual.some((name, index) => name !== expected[index])) {
    if (!actual.includes(data.licensePath)) fail('Evidence is missing upstream license: ' + data.licensePath)
    if (notices.some(path => !actual.includes(path))) fail('Evidence is missing upstream notice: ' + data.noticePath)
    fail('Evidence file set mismatch')
  }
  const lines = new Map()
  for (const file of data.files) {
    const bytes = readRegularFile(join(root, file.path), 'evidence/' + file.path, root)
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (digest !== file.sha256) fail('Evidence sha256 mismatch: ' + file.path)
    lines.set(file.path, bytes.toString('utf8').trimEnd().split('\n').length)
  }
  const license = readRegularFile(join(root, data.licensePath), 'evidence/' + data.licensePath, root)
  const notice = data.noticePath
    ? readRegularFile(join(root, data.noticePath), 'evidence/' + data.noticePath, root)
    : null
  return { lines, count: actual.length, license, notice }
}

function noticeUrlAllowed(source, registration) {
  if (registration === 'registered') return url => url.startsWith('https://')
  const base = source.url
  return url => url === base || url === base + '/tree/' + source.ref ||
    url.startsWith(base + '/blob/' + source.ref + '/')
}

function validateAttribution(root, data, evidence, registration) {
  const licenseBytes = readRegularFile(join(root, 'LICENSE.txt'), 'LICENSE.txt')
  const license = licenseBytes.toString('utf8')
  if (new RegExp(PLACEHOLDER_MARKER + '|\\b(?:placeholder|todo|tbd)\\b|replace\\s+me', 'i').test(license)) {
    fail('LICENSE.txt still contains scaffold placeholder text')
  }
  assertSafeContent(license, 'LICENSE.txt')
  if (evidence && !licenseBytes.equals(evidence.license)) fail('Evidence license differs from LICENSE.txt')
  const notice = readRegularFile(join(root, 'NOTICE.md'), 'NOTICE.md').toString('utf8')
  const refPattern = new RegExp('(^|[^0-9a-f])' + data.source.ref + '($|[^0-9a-f])')
  if (!refPattern.test(notice)) fail('NOTICE.md is missing the pinned 40-character revision ' + data.source.ref)
  assertSafeContent(notice, 'NOTICE.md', { allowedUrls: noticeUrlAllowed(data.source, registration) })
  if (data.noticePath) {
    const upstreamBytes = readRegularFile(join(root, 'UPSTREAM-NOTICE.txt'), 'UPSTREAM-NOTICE.txt')
    if (evidence && !upstreamBytes.equals(evidence.notice)) fail('Evidence notice differs from UPSTREAM-NOTICE.txt')
    const allowed = noticeUrlAllowed(data.source, registration)
    assertSafeContent(upstreamBytes.toString('utf8'), 'UPSTREAM-NOTICE.txt', { allowedUrls: allowed })
  }
}

export function checkExtension(directory, evidenceDir) {
  const root = assertUnlinkedPath(directory, 'extension directory')
  const stat = lstatSync(root, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) fail('Extension directory not found: ' + directory)
  const names = listTopLevel(root)
  const id = basename(root)
  assertId(id)
  const data = readManifest(join(root, 'manifest.json'))
  const { source, url } = validateHeader(data, id)
  const files = validateManifestFiles(data.files)
  const registration = validateRegisteredSource(data, id)
  if (registration === 'pending-review' && data.licensePath !== 'LICENSE') {
    fail('manifest.licensePath must be LICENSE for an unregistered source')
  }
  const expected = ['LICENSE.txt', 'NOTICE.md', 'manifest.json']
  if (data.noticePath) expected.push('UPSTREAM-NOTICE.txt')
  assert.deepEqual(names, expected.sort(), 'Extension directory file set mismatch')
  const evidence = evidenceDir ? verifyEvidence(evidenceDir, data) : null
  const paths = new Map(files.map(file => [file.path, evidence ? evidence.lines.get(file.path) : Infinity]))
  const context = { id, url, ref: source.ref, paths, scenarios: catalogScenarios() }
  const entries = validateEntries(data.entries, context)
  validateAttribution(root, data, evidence, registration)
  return {
    ok: true, mode: 'check', id, directory: root, files: names, entries, registration,
    evidence: evidence ? { directory: resolve(evidenceDir), files: evidence.count } : null,
  }
}
