import {createHash, randomUUID} from 'node:crypto'
import {closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync} from 'node:fs'
import {basename, dirname, join, resolve} from 'node:path'

export function requireThat(ok, code) {
  if (!ok) throw Object.assign(new Error(code), {code})
}
export const hash = data => createHash('sha256').update(data).digest('hex')
export const bytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')
export const decode = data => new TextDecoder('utf-8', {fatal:true}).decode(data)
export const isSlug = s => typeof s === 'string' && /^[a-z][a-z0-9-]{0,95}$/.test(s)
export const isHash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
export const spdx = new Set(['MIT','ISC','Apache-2.0','BSD-2-Clause','BSD-3-Clause','CC-BY-4.0','ISC AND MIT'])
export const clean = s => typeof s === 'string' && s.trim() && s.length <= 256 && !/[\x00-\x1f<>]/.test(s)

export function relativeFile(path) {
  requireThat(typeof path === 'string' && path.length <= 512, 'INVALID_PATH')
  for (const part of path.split('/')) {
    requireThat(part && !/[:\\<>?*|"%~\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
      !/^(?:con|prn|aux|nul|com\d|lpt\d|\.git|node_modules)(?:\.|$)/i.test(part), 'INVALID_PATH')
  }
  requireThat(!/(?:^|\/)skills\/scrolltide-ai-studio\/library(?:\/|$)/i.test(path), 'RESTRICTED_PATH')
  return path
}

export function safeURL(input) {
  requireThat(typeof input === 'string' && /^https:\/\//i.test(input) && !/[\\%\x00-\x20?#]/.test(input), 'INVALID_URL')
  const url = new URL(input)
  requireThat(!url.username && !url.password && !url.port && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname), 'INVALID_URL')
  const raw = input.slice(8).split('/').slice(1).join('/').replace(/\/$/, '')
  if (raw) relativeFile(raw)
  return url.href.replace(/\/$/, '')
}

// Each managed path is built from independently checked segments. Do not
// follow a link (including a dangling link) into a different workspace.
export function inside(root, path, createParents = false) {
  let current = realpathSync(root)
  const parts = relativeFile(path).split('/')
  for (const [i, part] of parts.entries()) {
    current = join(current, part)
    const stat = lstatSync(current, {throwIfNoEntry:false})
    requireThat(!stat?.isSymbolicLink(), 'LINKED_PATH')
    if (stat) requireThat(resolve(realpathSync(current)) === resolve(current), 'ALIASED_PATH')
    if (i < parts.length - 1 && !stat && createParents) mkdirSync(current, {recursive:true,mode:0o700})
  }
  return current
}

export function read(path, limit = 2 ** 20) {
  const stat = lstatSync(path)
  requireThat(stat.isFile() && stat.size <= limit && stat.nlink === 1, 'INVALID_INPUT')
  const data = readFileSync(path)
  requireThat(data.length === stat.size, 'CHANGED_INPUT')
  return data
}

export function readJSON(root, path, limit) {
  const file = inside(root, path)
  return existsSync(file) ? JSON.parse(decode(read(file, limit))) : null
}

// The immutable path variant uses link/create-new; rename alone may replace a
// competing writer's private file. Both variants fsync bytes before publication.
export function write(root, path, data, replace = false) {
  const dest = inside(root, path, true)
  const temp = join(dirname(dest), '.' + basename(dest) + '.' + randomUUID() + '.tmp')
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try { writeFileSync(fd, data); fsyncSync(fd) } finally { closeSync(fd) }
    if (replace) renameSync(temp, dest)
    else linkSync(temp, dest)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
  return dest
}

export function immutable(root, path, data) {
  try { write(root, path, data) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    requireThat(read(inside(root, path), data.length).equals(data), 'CONFLICT')
  }
}
