// Public baseline loader: extension manifests and official icon package pins only.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

const DEFAULT_ROOT = resolve(import.meta.dirname, '../..')
const SOURCE_REF = /^[0-9a-f]{40}$/
const REPO_URL = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})$/
const ICON_REF = /^(@iconify-json\/[a-z0-9][a-z0-9._-]*)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/

function readJson(path, label) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) throw new Error(label + ': expected a regular file')
  if (stat.size > 4 * 1024 * 1024) throw new Error(label + ': file is too large')
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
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
  const base = join(root, 'packages/design-knowledge/extensions')
  const directories = readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.isSymbolicLink())
    .map(entry => entry.name)
    .sort()
  const sources = directories.map(name =>
    validateSource(name, readJson(join(base, name, 'manifest.json'), 'manifest ' + name)))
  if (sources.length !== 20) throw new Error('Expected 20 public extension sources, found ' + sources.length)
  if (new Set(sources.map(source => source.id)).size !== sources.length) throw new Error('Duplicate extension source id')
  return sources
}

function safeRelativePath(value) {
  const parts = typeof value === 'string' ? value.split('/') : []
  const unsafe = typeof value !== 'string' || !value || value.startsWith('/') || /^[A-Za-z]:/.test(value) ||
    value.includes('\\') || parts.some(part => !part || part === '.' || part === '..')
  if (unsafe) throw new Error('Unsafe baseline license path')
  return value
}

function detectLicense(text) {
  const head = text.slice(0, 4096).toLowerCase()
  if (head.includes('isc license') || head.includes('permission to use, copy, modify, and/or distribute')) return 'ISC'
  if (head.includes('mit license') || head.includes('permission is hereby granted, free of charge')) return 'MIT'
  if (head.includes('apache license') && head.includes('version 2.0')) return 'Apache-2.0'
  if (head.includes('bsd 3-clause')) return 'BSD-3-Clause'
  if (head.includes('bsd 2-clause')) return 'BSD-2-Clause'
  return null
}

function readLicense(root, licensePath) {
  const relative = safeRelativePath(licensePath)
  const base = realpathSync(root)
  const full = resolve(base, relative)
  if (!full.startsWith(base + sep)) throw new Error('Baseline license path escapes root')
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) throw new Error('Missing public license file: ' + relative)
  const real = realpathSync(full)
  if (!real.startsWith(base + sep)) throw new Error('Baseline license path escapes root')
  if (stat.size === 0 || stat.size > 1024 * 1024) throw new Error('Invalid public license file size: ' + relative)
  return readFileSync(real, 'utf8')
}

function validateIcon(entry, root) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invalid icon lock entry')
  const sourceId = assertText(entry.sourceId, 'icon.sourceId', 100)
  const upstreamRef = assertText(entry.upstreamRef, 'icon.upstreamRef', 200)
  const match = ICON_REF.exec(upstreamRef)
  if (!match) throw new Error('Invalid icon upstreamRef: ' + sourceId)
  const version = assertText(entry.version, 'icon.version', 80)
  if (match[2] !== version) throw new Error('Icon upstreamRef version mismatch: ' + sourceId)
  const text = readLicense(root, entry.licensePath)
  const declared = typeof entry.license === 'string' ? entry.license.trim() : ''
  const registered = declared || detectLicense(text)
  return {
    kind: 'npm',
    sourceId,
    upstreamRef,
    package: match[1],
    version,
    licensePath: entry.licensePath,
    license: registered || null,
  }
}

function loadIcons(root) {
  const lock = readJson(join(root, 'registry/public-icons.lock.json'), 'public icon lock')
  if (!Array.isArray(lock?.entries)) throw new Error('Public icon lock is missing entries')
  const icons = lock.entries.map(entry => validateIcon(entry, root))
  if (icons.length !== 4) throw new Error('Expected 4 public icon packages, found ' + icons.length)
  if (new Set(icons.map(icon => icon.sourceId)).size !== icons.length) throw new Error('Duplicate icon source id')
  return icons
}

export function loadBaseline(root = DEFAULT_ROOT) {
  const base = resolve(root)
  const stat = lstatSync(base, { throwIfNoEntry: false })
  if (!stat || !stat.isDirectory()) throw new Error('Baseline root is not a directory')
  return { schemaVersion: 1, sources: loadSources(base), icons: loadIcons(base) }
}
