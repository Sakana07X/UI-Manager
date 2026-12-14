import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'

export function digest(body: string | Buffer) {
  return createHash('sha256').update(body).digest('hex')
}

export function inside(root: string, name: string) {
  const path = resolve(root, name)
  const parts = relative(root, path).split(sep)
  if (isAbsolute(name) || name.includes(':') || parts[0] === '..' || !parts[0]) {
    throw new Error(`Outside project: ${name}`)
  }
  let current = root
  for (const part of parts) {
    current = join(current, part)
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Linked path: ${name}`)
    }
  }
  return path
}

// A lock from an older distribution is a record, not a request to
// recompile with renamed inputs. Never treat an override as a core file.
export function rejectRetiredLock(root: string) {
  const path = inside(root,'.ui-manager/lock.json')
  if (!existsSync(path)) return
  const lock = JSON.parse(readFileSync(path,'utf8'))
  const retired = Array.isArray(lock?.assets) ? lock.assets
    .map((item:unknown) => (item as {path?:unknown}|null)?.path)
    .filter((p:unknown) => typeof p === 'string'
      && /^(?:icons\/demo\.json$|(?:tokens|motions|transitions|palettes|components|shells|recipes|audits|decisions)\/)/i.test(p)) : []
  if (!retired.length) return
  const files = retired.slice(0,8).map((p:string) => /^[a-z0-9-]+\/[a-z0-9_./-]{1,128}$/i.test(p) ? p : '(legacy)')
  throw new Error('Unavailable project asset: ' + files.join(', ') + (retired.length>8 ? ', …' : '')
    + '. Existing lock and generated files left unchanged.')
}

export function stamped(file: string, input: string) {
  const body = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd() + '\n'
  const mark = `ui-manager sha256:${digest(body)}`
  const header = /\.(vue|svg)$/.test(file) ? `<!-- ${mark} -->` : `/* ${mark} */`
  return header + '\n' + body
}

export function exclusive(path: string, data: string | Buffer) {
  const fd = openSync(path, 'wx')
  try {
    writeFileSync(fd, data)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

type Entry = { file: string; before: string | null; after: string | null }
type Journal = { id: string; entries: Entry[] }
type Files = Record<string, string>
const state = '.ui-manager/generated.json'
const journal = '.ui-manager/transaction.json'
const validName = /^(?:[a-z][a-z0-9-]*\.layout\.vue|(?:layout|tokens|transitions)\.css|icons-sprite\.svg|(?:motion|icons)\.d\.ts)$/

function output(root: string, file: string) {
  if (file === state) return inside(root, state)
  if (!validName.test(file)) throw new Error(`Invalid generated file: ${file}`)
  return inside(root, 'src/ui-gen/' + file)
}

function current(path: string) {
  return existsSync(path) ? digest(readFileSync(path)) : null
}

function plan(root: string, files: Files, restore: string[]) {
  const record = inside(root, state)
  const old: Files = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : {}
  const next = Object.fromEntries(Object.keys(files).sort().map(k => [k, digest(files[k]!)]))
  const entries: Entry[] = []
  for (const file of new Set([...Object.keys(old), ...Object.keys(files)])) {
    if (!validName.test(file)) throw new Error('Unexpected manifest entry: ' + file)
    const path = output(root, file)
    const before = current(path)
    const after = next[file] ?? null
    if (before && !Object.hasOwn(old, file)) throw new Error('Unmanaged: ' + path)
    if (before && before !== old[file]) {
      const backup = path + '.' + randomUUID() + '.bak'
      exclusive(backup, readFileSync(path))
      if (!restore.includes(file)) throw new Error(`Modified: ${file}, backup: ${backup}`)
    }
    if (before !== after) entries.push({ file, before, after })
  }
  const snapshot = JSON.stringify(next, null, 2) + '\n'
  const before = current(record)
  const after = digest(snapshot)
  if (before !== after) entries.push({ file: state, before, after })
  return { entries, data: { ...files, [state]: snapshot } }
}

function cleanup(root: string, tx: Journal) {
  for (const {file} of tx.entries) {
    const base = output(root, file) + '.' + tx.id
    for (const path of [base + '.tmp', base + '.old.tmp']) {
      if (existsSync(path)) unlinkSync(path)
    }
  }
}

function recover(root: string) {
  const path = inside(root, journal)
  if (!existsSync(path)) return
  const tx: Journal = JSON.parse(readFileSync(path, 'utf8'))
  if (!/^[0-9a-f-]{36}$/.test(tx.id)) throw new Error('Invalid transaction')
  for (const {file, before, after} of tx.entries.toReversed()) {
    const dest = output(root, file)
    const actual = current(dest)
    if (actual === before) continue
    if (actual !== after) throw new Error('Recovery conflict: ' + file)
    const copy = inside(root, relative(root, dest + '.' + tx.id + '.old.tmp'))
    if (before === null) unlinkSync(dest)
    else if (current(copy) === before) renameSync(copy, dest)
    else throw new Error('Invalid recovery file: ' + file)
  }
  unlinkSync(path)
  cleanup(root, tx)
}

function applyBatch(root: string, tx: Journal, data: Files, unchanged: () => void) {
  const log = inside(root, journal)
  try {
    for (const {file, before, after} of tx.entries) {
      const dest = output(root, file)
      const base = dest + '.' + tx.id
      if (before) exclusive(base + '.old.tmp', readFileSync(dest))
      if (after) exclusive(base + '.tmp', data[file]!)
      if (before && current(base + '.old.tmp') !== before) throw new Error('Conflict: ' + file)
    }
    unchanged()
    exclusive(log + '.' + tx.id + '.tmp', JSON.stringify(tx))
    renameSync(log + '.' + tx.id + '.tmp', log)
    for (const {file, before, after} of tx.entries) {
      const dest = output(root, file)
      if (current(dest) !== before) throw new Error('Conflict: ' + file)
      if (after) renameSync(dest + '.' + tx.id + '.tmp', dest)
      else unlinkSync(dest)
    }
    unlinkSync(log)
  } catch (error) {
    recover(root)
    throw error
  } finally {
    if (!existsSync(log)) cleanup(root, tx)
  }
}

function acquire(path: string) {
  if (existsSync(path)) {
    const pid = Number(readFileSync(path, 'utf8'))
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid build lock')
    try {
      process.kill(pid, 0)
      throw new Error('Concurrent project build')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
    unlinkSync(path)
  }
  exclusive(path, String(process.pid))
}

export function commitBatch(root: string, files: Files, restore: string[], unchanged: () => void) {
  mkdirSync(inside(root, '.ui-manager'), {recursive: true})
  const lock = inside(root, '.ui-manager/build.lock')
  acquire(lock)
  try {
    recover(root)
    mkdirSync(inside(root, 'src/ui-gen'), {recursive: true})
    const {entries, data} = plan(root, files, restore)
    if (entries.length) applyBatch(root, {id: randomUUID(), entries}, data, unchanged)
    return entries.filter(e => e.file !== state).map(e => 'src/ui-gen/' + e.file)
  } finally {
    unlinkSync(lock)
  }
}
