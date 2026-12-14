import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {activity} from './activity.mjs'
import {uiManager} from '@ui-manager/target-vue3/plugin'

const root = fileURLToPath(new URL('./', import.meta.url))
const cli = resolve(root, '../../target/debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
function diagnostics(server) {
  const activityHandler = activity(root)
  server.middlewares.use((req, res, next) => {
    if (activityHandler(req, res)) return
    if (req.url !== '/__ui-manager/doctor') return next()
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'GET' || !/^127\.0\.0\.1(:\d+)?$/.test(req.headers.host ?? '') ||
        (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) {
      res.writeHead(403).end('{}')
      return
    }
    execFile(cli, ['doctor','--workspace-dir',root,'--json'], {
      cwd:root, timeout:10000, windowsHide:true, maxBuffer:65536,
    }, (error, stdout) => {
      try {
        if (error) throw error
        const report = JSON.parse(stdout)
        if (report.kind !== 'doctor' || !report.checks) throw new Error()
        const checks = {}
        for (const key of ['project','lock','layout','cli','writable']) {
          if (typeof report.checks[key] === 'boolean') checks[key] = report.checks[key]
        }
        res.end(JSON.stringify({kind:'doctor',checks}))
      } catch {
        res.writeHead(503).end('{}')
      }
    })
  })
}
export default defineConfig(async () => ({
  root,
  server:{host:'127.0.0.1', cors:false},
  preview:{host:'127.0.0.1', cors:false},
  plugins:[vue(),uiManager(),
    ...(process.env.UI_MANAGER_STUDIO_FIXTURE ? [(await import('./studio.vite.mjs')).studioFixture()] : []),
    {
    name:'workspace-doctor',
    configureServer:diagnostics,
    configurePreviewServer:diagnostics,
  }],
}))
