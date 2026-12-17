// Ancestor-safe path checks for scaffold inputs and outputs.
import { lstatSync, realpathSync } from 'node:fs'
import { join, parse, resolve, sep } from 'node:path'
import { PUBLIC_BLOCKED, fail } from './scaffold-spec.mjs'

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

function assertSegment(part, label) {
  if (part.startsWith('.') || (part.toLowerCase() !== 'target' && PUBLIC_BLOCKED.test(part))) {
    fail(label + ': linked or forbidden path segment ' + part)
  }
}

function checkExisting(anchor, path, label) {
  const anchorStat = lstatSync(anchor, { throwIfNoEntry: false })
  if (anchorStat && fold(realpathSync.native(anchor)) !== fold(anchor)) fail(label + ': allowed root is linked')
  let current = anchor
  for (const part of relativeParts(anchor, path)) {
    assertSegment(part, label)
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink() || fold(realpathSync.native(current)) !== fold(current)) {
      fail(label + ': symbolic link or junction is not allowed: ' + part)
    }
  }
}

export function assertUnlinkedPath(inputPath, label) {
  const path = resolve(inputPath)
  checkExisting(chooseAnchor(path), path, label)
  return path
}
