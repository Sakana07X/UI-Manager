// Public baseline loader: extension manifests and official icon package pins only.
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

const DEFAULT_ROOT = resolve(import.meta.dirname, '../..')
const SOURCE_REF = /^[0-9a-f]{40}$/
const REPO_URL = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})$/
const ICON_REF = /^(@iconify-json\/[a-z0-9][a-z0-9._-]*)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/
const LICENSE_DIR = 'registry/core/shared/icons/licenses'
const MIT_GRANT = 'Permission is hereby granted, free of charge, to any person obtaining a copy'
const ICON_RULES = new Map([
  ['lucide', { sourceId: 'lucide-icons', license: 'ISC', header: 'ISC License', marker: 'The MIT License (MIT) (for the icons listed above)' }],
  ['tabler', { sourceId: 'tabler-icons', license: 'MIT', header: 'MIT License', marker: MIT_GRANT }],
  ['ph', { sourceId: 'phosphor-icons', license: 'MIT', header: 'MIT License', marker: MIT_GRANT }],
  ['heroicons', { sourceId: 'heroicons', license: 'MIT', header: 'MIT License', marker: MIT_GRANT }],
])

function verifiedPath(root, relative, kind, label) {
  const parts = relative.split('/')
  let current = root
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index])
    const stat = lstatSync(current, { throwIfNoEntry: false })
    const last = index === parts.length - 1
    const expectDirectory = !last || kind === 'dir'
    if (!stat || stat.isSymbolicLink() || (expectDirectory ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error(label + ': invalid or linked path')
    }
  }
  if (!resolve(current).startsWith(resolve(root) + sep)) throw new Error(label + ': path escapes root')
  return current
}

function readVerifiedFile(root, relative, label) {
  const current = verifiedPath(root, relative, 'file', label)
  const size = lstatSync(current).size
  if (size === 0 || size > 1024 * 1024) throw new Error(label + ': file size is invalid')
  return readFileSync(current, 'utf8')
}

function readJson(root, relative, label) {
  const text = readVerifiedFile(root, relative, label)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(label + ': invalid JSON')
  }
}

function assertText(value, label, limit = 200) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\x00-\x1f]/.test(value)) {
    throw new Error('Invalid baseline field: ' + label)
  }
  return value.trim()
}

function validateSource(directory, manifest) {
  const source = manifest?.source
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Missing manifest source')
  const id = assertText(source.id, 'source.id', 100)
  if (id !== directory) throw new Error('Manifest source id does not match directory')
  const name = assertText(source.name, 'source.name')
  const url = assertText(source.url, 'source.url', 300)
  const match = REPO_URL.exec(url)
  if (!match || match[1] === '.' || match[1] === '..' || match[2] === '.' || match[2] === '..') {
    throw new Error('Unsupported source URL: ' + id)
  }
  const version = assertText(source.version, 'source.version', 80)
  if (!SOURCE_REF.test(source.ref)) throw new Error('Invalid source ref: ' + id)
  const license = assertText(source.license, 'source.license', 80)
  return { kind: 'github', id, name, url, repo: match[1] + '/' + match[2], version, ref: source.ref, license }
}

function loadSources(root) {
  const base = 'packages/design-knowledge/extensions'
  const directory = verifiedPath(root, base, 'dir', 'extension directory')
  const entries = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() || entry.isSymbolicLink())
    .map(entry => entry.name)
    .sort()
  const sources = entries.map(name =>
    validateSource(name, readJson(root, base + '/' + name + '/manifest.json', 'manifest ' + name)))
  if (sources.length !== 20) throw new Error('Expected 20 public extension sources, found ' + sources.length)
  if (new Set(sources.map(source => source.id)).size !== sources.length) throw new Error('Duplicate extension source id')
  return sources
}

export function resolveIconRule(sourceId, upstreamRef) {
  const match = ICON_REF.exec(upstreamRef)
  if (!match) throw new Error('Invalid icon upstreamRef: ' + sourceId)
  const pack = match[1].slice('@iconify-json/'.length)
  const rule = ICON_RULES.get(pack)
  if (!rule || rule.sourceId !== sourceId) throw new Error('Unregistered icon package: ' + sourceId)
  return {
    packageName: match[1], version: match[2], pack, rule, licensePath: LICENSE_DIR + '/' + pack + '.txt',
  }
}

function verifyLicenseText(rule, text, sourceId) {
  const lines = text.replaceAll('\r\n', '\n').split('\n').map(line => line.trim()).filter(Boolean)
  if (lines[0] !== rule.header || !lines.includes(rule.marker)) {
    throw new Error('Unexpected public license text: ' + sourceId)
  }
  return rule.license
}

function validateIcon(entry, root) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid icon lock entry')
  const sourceId = assertText(entry.sourceId, 'icon.sourceId', 100)
  const upstreamRef = assertText(entry.upstreamRef, 'icon.upstreamRef', 200)
  const resolved = resolveIconRule(sourceId, upstreamRef)
  const version = assertText(entry.version, 'icon.version', 80)
  if (resolved.version !== version) throw new Error('Icon upstreamRef version mismatch: ' + sourceId)
  if (entry.licensePath !== resolved.licensePath) throw new Error('Unexpected icon license path: ' + sourceId)
  const text = readVerifiedFile(root, resolved.licensePath, 'icon license')
  const license = verifyLicenseText(resolved.rule, text, sourceId)
  const declared = typeof entry.license === 'string' ? entry.license.trim() : ''
  if (declared && declared.toLowerCase() !== license.toLowerCase()) throw new Error('Icon license mismatch: ' + sourceId)
  return {
    kind: 'npm', sourceId, upstreamRef, package: resolved.packageName, version,
    licensePath: resolved.licensePath, license,
  }
}

function loadIcons(root) {
  const lock = readJson(root, 'registry/public-icons.lock.json', 'public icon lock')
  if (!Array.isArray(lock?.entries)) throw new Error('Public icon lock is missing entries')
  const icons = lock.entries.map(entry => validateIcon(entry, root))
  if (icons.length !== 4) throw new Error('Expected 4 public icon packages, found ' + icons.length)
  if (new Set(icons.map(icon => icon.sourceId)).size !== icons.length) throw new Error('Duplicate icon source id')
  return icons
}

export function loadBaseline(root = DEFAULT_ROOT) {
  const base = resolve(root)
  const stat = lstatSync(base, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Baseline root is not a directory')
  return { schemaVersion: 1, sources: loadSources(base), icons: loadIcons(base) }
}
