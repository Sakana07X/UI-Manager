// Desktop development bridge: read only the current project's bounded event journal.
// The client never supplies paths, command names, project IDs or task IDs.
import { createHash } from 'node:crypto'
import { lstatSync, realpathSync, readFileSync } from 'node:fs'
import { basename, isAbsolute, join, toNamespacedPath } from 'node:path'
import { homedir } from 'node:os'

const entries = ['cli', 'mcp', 'desktop', 'hook', 'ci']
const commands = ['context', 'check', 'build', 'icon search', 'motion get', 'review add', 'review pull', 'review resolve', 'stats', 'new']
const numeric = n => Number.isSafeInteger(n) && n >= 0 ? n : null

function readState(base, name) {
  const file = join(base, name)
  if (realpathSync.native(file) !== file || !lstatSync(file).isFile() || lstatSync(file).size > 512 * 1024) {
    throw new Error('Unexpected state file')
  }
  return readFileSync(file, 'utf8')
}

export function summary(root, home) {
  if (!home || !isAbsolute(home)) return { events: [], usage: null }
  const canonical = realpathSync.native(root)
  // Match the normalized, per-worktree identity from ui-manager-core/projects.
  const value = process.platform === 'win32' ? toNamespacedPath(canonical).toLowerCase().replaceAll('\\','/') : canonical
  const slug = basename(canonical).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-').slice(0,48) || 'project'
  const id = slug + '_' + createHash('sha256').update(value).digest('hex').slice(0, 12)
  const state = join(realpathSync.native(home), 'projects', id)
  const events = []
  let usage = null
  const rows = readState(state, 'activity.jsonl').trim().split('\n').reverse()
  for (const raw of rows) {
    let item
    try { item = JSON.parse(raw) } catch { continue }
    if (item?.project !== id || !commands.includes(item.command)) continue
    events.push({
      command: item.command,
      entry: entries.includes(item.entry) ? item.entry : null,
      page: ['connect','studio','library','review'].includes(item.page) ? item.page : null,
      ok: item.result === 'ok', duration: numeric(item.durationMs),
    })
    if (events.length === 1 && typeof item.task === 'string' && /^[0-9a-f]{12}$/.test(item.task)) {
      try {
        const task = JSON.parse(readState(state, 'task-' + item.task + '.json'))
        if (task.scope?.[0] === id) usage = {
          calls: numeric(task.calls), bytes: numeric(task.bytes), estimatedTokens: numeric(task.estimatedTokens),
          context: numeric(task.context), results: numeric(task.results)
        }
      } catch { /* Task summary may have expired independently. */ }
    }
    if (events.length >= 8) break
  }
  return { events, usage }
}

export function activity(root) {
  const home = process.env.UI_MANAGER_HOME ??
    (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'UI-Manager-Data') :
      process.env.XDG_DATA_HOME ? join(process.env.XDG_DATA_HOME, 'UI-Manager-Data') : join(homedir(), '.local/share/UI-Manager-Data'))
  return (req, res) => {
    if (req.url !== '/__ui-manager/activity') return false
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    if (req.method !== 'GET' || !/^127\.0\.0\.1(:\d+)?$/.test(req.headers.host ?? '') ||
        req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['x-ui-manager'] !== 'workbench' ||
        (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) {
      res.writeHead(403).end('{}')
      return true
    }
    try { res.end(JSON.stringify(summary(root, home))) }
    catch { res.end(JSON.stringify({events:[], usage:null})) }
    return true
  }
}
