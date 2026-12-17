// Ancestor-safe path checks for scaffold inputs and outputs.
import { lstatSync, realpathSync } from 'node:fs'
import { join, parse, resolve, sep } from 'node:path'
import { assertPublicFilePath } from '../quality/files.mjs'
import { fail } from './scaffold-spec.mjs'

const repoRoot = realpathSync.native(resolve(import.meta.dirname, '../..'))
const fold = value => process.platform === 'win32' ? value.toLowerCase() : value

function isWithin(root, child) {
  const base = fold(root)
  const target = fold(child)
  if (base === target) return true
  return target.startsWith(base.endsWith(sep) ? base : base + sep)
}

function chooseAnchor(path) {
  const cwd = resolve(process.cwd())
  for (const candidate of [repoRoot, cwd]) if (isWithin(candidate, path)) return candidate
  return parse(path).root || parse(resolve(path)).root
}

function relativeParts(anchor, target) {
  const base = fold(anchor)
  const offset = base.endsWith(sep) ? base.length : base.length + 1
  return fold(target).slice(offset).split(/[\\/]/).filter(Boolean)
}

function assertNoTraversal(inputPath, label) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) fail(label + ': expected a path')
  if (inputPath.split(/[\\/]/).some(part => part === '..')) fail(label + ': path traversal is not allowed')
}

function assertPublicSegment(part, label) {
  if (part.startsWith('.')) fail(label + ': linked or forbidden path segment ' + part)
  if (part.toLowerCase() === 'target') return
  try {
    assertPublicFilePath('packages/design-knowledge/extensions/' + part + '/manifest.json')
  } catch {
    fail(label + ': linked or forbidden path segment ' + part)
  }
}

function checkExisting(anchor, path, label, validateSegment) {
  const parts = relativeParts(anchor, path)
  for (const part of parts) validateSegment(part)
  const anchorStat = lstatSync(anchor, { throwIfNoEntry: false })
  if (anchorStat && fold(realpathSync.native(anchor)) !== fold(anchor)) fail(label + ': allowed root is linked')
  let current = anchor
  for (const part of parts) {
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink() || fold(realpathSync.native(current)) !== fold(current)) {
      fail(label + ': symbolic link or junction is not allowed: ' + part)
    }
  }
}

function assertUnlinked(inputPath, label, validateSegment) {
  assertNoTraversal(inputPath, label)
  const path = resolve(inputPath)
  checkExisting(chooseAnchor(path), path, label, validateSegment)
  return path
}

export function assertUnlinkedPath(inputPath, label) {
  return assertUnlinked(inputPath, label, part => assertPublicSegment(part, label))
}

export function assertLinkedFreePath(inputPath, label) {
  return assertUnlinked(inputPath, label, () => {})
}

export function assertEvidencePath(inputPath, root, label) {
  assertNoTraversal(inputPath, label)
  const path = resolve(inputPath)
  const base = resolve(root)
  if (!isWithin(base, path)) fail(label + ': path escapes the evidence directory')
  checkExisting(base, path, label, () => {})
  return path
}
