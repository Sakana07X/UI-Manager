import { randomBytes } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import type { Plugin, ResolvedConfig } from 'vite'
import { digest, inside } from './files.js'
import { slotIds, validate } from './model.js'

const endpoint = '/__ui-manager/preview'
const script = endpoint + '-client.js'
const loopback = '127.0.0.1'
const states = ['ideal', 'loading', 'empty', 'error', 'stress'] as const
type Fixture = typeof states[number]
type Routing = 'history' | 'hash'
export type PreviewOptions = {
  routing: Routing
  /** Only asynchronous pages with a development data adapter belong here. */
  fixtures?: Record<string, readonly Fixture[]>
}
type Surface = { id: string; route: string; states: readonly Fixture[]; slots: string[] }
type Selection = { client: string; pageId: string; slot: string | null; seq: number }

function briefBytes(root: string) {
  const path = inside(root, '.ui-manager.json')
  const info = lstatSync(path)
  if (!info.isFile() || info.size > 512 * 1024) throw Error('Unsupported preview brief')
  return readFileSync(path)
}

function projectHash(root: string) {
  // Shared canonicalization with the desktop. Never disclose the directory itself.
  const name = process.platform === 'win32'
    ? root.replace(/^\\\\\?\\/, '').replaceAll('\\', '/').replace(/^[A-Z]:/, s => s.toLowerCase())
    : root
  return digest(name.replace(/\/$/, ''))
}

function surfaces(root: string, bytes: Buffer, {routing, fixtures = {}}: PreviewOptions) {
  if (routing !== 'history' && routing !== 'hash') throw Error('Specify the project router mode')
  const input = JSON.parse(bytes.toString('utf8'))
  const project = validate(root, input)
  const pages: Surface[] = []
  for (const page of project.pages) {
    // A dynamic route requires a separately confirmed concrete path. Never guess a parameter.
    if (page.bindingPending || !/^\/(?:[\w-]+\/)*[\w-]*$/.test(page.route)) continue
    const modes = Object.hasOwn(fixtures, page.id) ? fixtures[page.id] : []
    if (!Array.isArray(modes) || modes.some(mode => !states.includes(mode)) ||
        new Set(modes).size !== modes.length || (modes.length && input.dataPreviewMode !== 'dev-fixture')) {
      throw Error('Unsupported preview fixture')
    }
    pages.push({ id:page.id, route:page.route, states:[...modes], slots:slotIds(page) })
  }
  if (Object.keys(fixtures).some(id => !pages.some(page => page.id === id))) {
    throw Error('Unbound preview fixture')
  }
  if (!pages.length) throw Error('No bound static pages for preview')
  return pages
}

// This function runs in the user's existing development page only. No host bridge,
// source text, business values, editing commands or selectors supplied by the host.
function observe(routing: Routing, pages: Surface[], destination: string, session: string) {
  const query = new URLSearchParams(location.search)
  const client = query.get('ui-preview-client')
  if (window.top !== window || !client || !/^[a-f0-9]{32}$/.test(client)) return
  const path = () => routing === 'hash' ? location.hash.slice(1).split('?')[0] : location.pathname
  const page = pages.find(entry => entry.route === path())
  if (!page) return
  const state = query.get('ui-preview')
  if (state && !page.states.some(value => value === state)) return
  if (state) document.documentElement.dataset.uiPreview = state

  let queue = Promise.resolve()
  function report(slot: string | null) {
    const body = JSON.stringify({session, client, pageId:page!.id, slot})
    queue = queue.then(async () => {
      await fetch(destination, {
        method:'POST', mode:'same-origin', credentials:'omit', redirect:'error',
        headers:{'Content-Type':'application/json'}, body, signal:AbortSignal.timeout(2000),
      })
    }).catch(() => { /* Lost connection: desktop returns to the wireframe. */ })
  }
  let mounted: Element | null = null
  function update() {
    const roots = document.querySelectorAll('.ui-page[data-page]')
    const candidate = roots.length === 1 && path() === page!.route &&
      roots[0]!.getAttribute('data-page') === page!.id ? roots[0]! : null
    if (candidate && candidate !== mounted) report(null)
    mounted = candidate
  }
  const observer = new MutationObserver(update)
  observer.observe(document.documentElement, {
    subtree:true, childList:true, attributes:true, attributeFilter:['data-page'],
  })
  update()
  document.addEventListener('click', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return
    update()
    const item = event.target.closest('.ui-block[data-slot],[data-overlay]')
    if (!mounted || !item || item.closest('[data-page]') !== mounted) return
    const slot = item.getAttribute('data-slot') ?? item.getAttribute('data-overlay')
    if (!slot || !page.slots.includes(slot)) return
    const matches = Array.from(mounted.querySelectorAll('[data-slot],[data-overlay]'))
      .filter(el => (el.getAttribute('data-slot') ?? el.getAttribute('data-overlay')) === slot)
    if (matches.length === 1) report(slot)
  }, true)
}

async function readEvent(req: IncomingMessage) {
  let count = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    count += chunk.length
    if (count > 512) throw Error('Invalid selection')
    chunks.push(chunk)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (Object.keys(value).sort().join() !== 'client,pageId,session,slot' ||
    typeof value.client !== 'string' || !/^[0-9a-f]{32}$/.test(value.client)) {
    throw Error('Invalid selection')
  }
  return value as {session:string; client:string; pageId:string; slot:string|null}
}

/** Explicit opt-in. Does not start a server, load a config, write files, or run a project command. */
export function uiManagerPreview(options: PreviewOptions): Plugin {
  const {routing} = options
  const bindings = new WeakMap<ResolvedConfig, (url:string) => boolean>()
  return {
    name:'ui-manager-project-preview',
    apply:'serve',
    configureServer(server) {
      const {config, httpServer} = server
      if (!httpServer || config.base !== '/' || config.server.host !== loopback ||
          config.server.https || config.server.proxy || config.server.cors !== false) {
        throw Error('Preview requires direct HTTP on 127.0.0.1, root base, cors:false and no proxy')
      }
      const root = realpathSync.native(config.root)
      const bytes = briefBytes(root)
      const pages = surfaces(root, bytes, options)
      const session = randomBytes(16).toString('hex')
      const registration = {
        version:1, projectHash:projectHash(root), briefHash:digest(bytes), session, routing,
        pages:pages.map(({id, states}) => ({id, states})),
      }
      const clientScript = '(' + observe.toString() + ')(' +
        [routing, pages, endpoint, session].map(x => JSON.stringify(x)).join(',') + ');'
      let selection: Selection | null = null
      let seq = 0
      let active: {client:string; route:string; state:string|null} | null = null
      bindings.set(config, raw => {
        const [path, search] = raw.split('?')
        const query = new URLSearchParams(search)
        const client = query.get('ui-preview-client')
        if (!client || !/^[a-f0-9]{32}$/.test(client) || !path ||
            query.getAll('ui-preview-client').length !== 1 || query.getAll('ui-preview').length > 1) return false
        const state = query.get('ui-preview')
        if (!pages.some(page => (routing === 'hash' ? path === '/' : page.route === path) &&
            (state === null || page.states.some(mode => mode === state)))) return false
        // Only the latest explicitly navigated document can suggest targets.
        active = {client, route:path, state}
        selection = null
        return true
      })
      httpServer.once('listening', () => {
        const address = httpServer.address()
        if (address && typeof address === 'object' && address.address === loopback) {
          config.logger.info('[UI-Manager] Preview port ' + address.port + ' · session ' + session.slice(0,8))
        }
      })
      // Only a bounded, advisory selection. Never grant read/write or native authority to this page.
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== endpoint && req.url !== script) return next()
        const send = (status: number, body = '{}', type = 'application/json') => {
          res.writeHead(status, {
            'Content-Type':type, 'Content-Length':Buffer.byteLength(body), 'Cache-Control':'no-store',
            'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
          })
          res.end(body)
        }
        const address = httpServer.address()
        if (!address || typeof address !== 'object' || address.address !== loopback || address.port < 1024 ||
            req.socket.remoteAddress !== loopback || req.headers.host !== loopback + ':' + address.port ||
            (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) ||
            (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return send(403)
        try {
          const current = () => digest(briefBytes(root)) === registration.briefHash
          if (!current()) return send(409)
          if (req.url === script) {
            if (req.method !== 'GET' || req.headers['sec-fetch-dest'] !== 'script' ||
                req.headers['sec-fetch-site'] !== 'same-origin') return send(403)
            return send(200, clientScript, 'text/javascript')
          }
          if (req.method === 'GET') {
            const payload = JSON.stringify({...registration, selection})
            if (Buffer.byteLength(payload) > 65536) return send(413)
            return send(200, payload)
          }
          if (req.method !== 'POST' || req.headers.origin !== 'http://' + req.headers.host ||
              req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['content-type'] !== 'application/json') {
            return send(403)
          }
          const event = await readEvent(req)
          const page = pages.find(p => p.id === event.pageId)
          if (!page || (event.slot !== null && !page.slots.includes(event.slot))) return send(400)
          if (!active || active.client !== event.client || event.session !== session || !current()) return send(409)
          const {route, state} = active
          if ((routing === 'history' && page.route !== route) ||
              (state !== null && !page.states.some(mode => mode === state)) ||
              (selection && selection.pageId !== event.pageId) || (!selection && event.slot !== null)) return send(409)
          selection = {client:event.client, pageId:page.id, slot:event.slot, seq:++seq}
          send(200)
        } catch { send(400) }
      })
    },
    transformIndexHtml(_html, ctx) {
      if (!ctx.server || !bindings.get(ctx.server.config)?.(ctx.originalUrl ?? ctx.path)) return
      return [{tag:'script', attrs:{src:script}, injectTo:'head-prepend'}]
    },
  }
}
