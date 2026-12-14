// Explicit, loopback-only development fixture. Production uses the native host.
// The renderer never supplies a project path or a command line.
import { execFile } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const repo = resolve(import.meta.dirname, '../..')
const cli = join(repo, 'target/debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
const operations = new Set(['studio read','studio preview','studio apply','studio undo','studio save'])

function fixture() {
  const requested = process.env.UI_MANAGER_STUDIO_FIXTURE
  if (!requested) throw Error('Select an isolated studio fixture')
  const workspace = resolve(requested)
  const folder = dirname(workspace)
  if (basename(workspace) !== 'workspace' || !/^studio-[a-z0-9_-]+$/i.test(basename(folder)) ||
    dirname(folder) !== join(repo,'target') || realpathSync(workspace) !== workspace ||
    lstatSync(folder).isSymbolicLink() || lstatSync(workspace).isSymbolicLink()) {
    throw Error('Studio fixture must be an isolated target/studio-*/workspace')
  }
  const home = join(folder,'state')
  if (lstatSync(home,{throwIfNoEntry:false})?.isSymbolicLink()) throw Error('Linked state directory')
  return {workspace, home}
}

function register(server) {
  const selected = fixture()
  server.middlewares.use(async (req,res,next) => {
    if (req.url !== '/__ui-manager/studio') return next()
    const host = '127.0.0.1:' + req.socket.localPort
    const send = (code, data) => {
      res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
      res.end(JSON.stringify(data))
    }
    if (req.method !== 'POST' || req.headers.host !== host || req.headers.origin !== 'http://' + host ||
        req.socket.remoteAddress !== '127.0.0.1' || req.headers['content-type'] !== 'application/json') {
      return send(403,{error:'Local studio request required'})
    }
    try {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 131072) return send(413,{error:'Studio request too large'})
        chunks.push(chunk)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!operations.has(body.op) || Object.keys(body).length !== 2 || !body.payload ||
          Array.isArray(body.payload) || typeof body.payload !== 'object') {
        return send(400,{error:'Unsupported studio request'})
      }
      const current = fixture()
      if (current.workspace !== selected.workspace) return send(409,{error:'Fixture changed'})
      const child = execFile(cli, [...body.op.split(' '),'--workspace-dir',selected.workspace,'--stdin','--json'],
        {cwd:repo, windowsHide:true, timeout:30000, maxBuffer:1024 * 1024,
          env:{...process.env, UI_MANAGER_HOME:selected.home}}, (err,stdout,stderr) => {
          try {
            if (err) {
              const message = JSON.parse(stderr).message
              return send(409,{error:typeof message === 'string' ? message.slice(0,300) : 'Studio check failed'})
            }
            send(200, JSON.parse(stdout))
          } catch {
            send(503,{error:'Studio compiler unavailable'})
          }
        })
      child.stdin.on('error', () => {}) // launch errors reach the completion callback
      child.stdin.end(JSON.stringify(body.payload))
    } catch {
      send(400,{error:'Invalid or unavailable studio fixture'})
    }
  })
}
export function studioFixture() {
  return {name:'ui-manager-studio-fixture',configureServer:register,configurePreviewServer:register}
}
