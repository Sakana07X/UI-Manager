import assert from 'node:assert/strict'
import {mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import vue from '@vitejs/plugin-vue'
import {build, check, lock} from '@ui-manager/target-vue3'
import {uiManagerPreview} from '@ui-manager/target-vue3/preview'

export const repo = realpathSync.native(resolve(import.meta.dirname, '../../..'))
export const states = ['ideal','loading','empty','error','stress']
export const endpoint = '/__ui-manager/preview'

// Generate every application file from constants. No existing project, env file or Vite config.
export function fixture(t, routing, mode='dev-fixture', single=false) {
  const parent = join(repo,'target/desktop-native/preview-probe')
  mkdirSync(parent,{recursive:true})
  assert.equal(realpathSync.native(parent),parent)
  const tmp = mkdtempDisposableSync(join(parent,'probe-'))
  // A released WebView profile may remain locked briefly after the native test returns.
  t.after(async () => {
    const deadline = performance.now() + 5000
    for (;;) {
      try { tmp.remove(); return }
      catch (error) {
        const left = deadline - performance.now()
        if (!['EPERM','EBUSY','ENOTEMPTY'].includes(error.code) || left <= 0) throw error
        await new Promise(done => setTimeout(done, Math.min(150,left)))
      }
    }
  })
  const home = join(tmp.path,'state')
  const root = join(tmp.path,'workspace')
  mkdirSync(home)
  mkdirSync(root)
  const page = (id, slot, route='/'+id) => ({
    id, title:id, view:'src/views/'+id+'.vue', route, shellMode:'default', overlays:[],
    regions:{main:[{grid:'12',blocks:[{component:'ui-card',id:slot,span:12}]}]},
  })
  const pages = [page('inbox','messages')]
  if (!single) pages.push(page('status','details'),page('detail','heading','/item/:id'))
  const brief = {
    schemaVersion:1, projectName:'Preview fixture', target:'vue3', dataPreviewMode:mode,
    targetDevices:'responsive', lang:'en', gateLevel:'L1', enabledPacks:['core'],
    typographyScale:'tool-compact', density:'comfortable', motionLevel:'none',
    pages, palette:{preset:'runtime-neutral',modes:['light','dark']},
    icons:{pack:'tabler',strokeWidth:2,size:'1em'},
    routeTransitions:{
      defaults:{sibling:'none',drillDown:'none',shellSwitch:'none'},
      overrides:[],loadingBarDelayMs:150,scrollRestore:true,
    },
    appShell:{blueprint:'app-workspace',persistentSlots:[],
      navigation:[{id:'inbox',route:'/inbox',label:'Inbox'}]},
  }
  const bytes = JSON.stringify(brief,null,2)+'\n'
  writeFileSync(join(root,'.ui-manager.json'),bytes)
  mkdirSync(join(root,'src/views'),{recursive:true})
  for (const entry of pages) {
    const slot=entry.regions.main[0].blocks[0].id
    writeFileSync(join(root,entry.view),[
      '<script setup lang="ts">',
      "import PageLayout from '../ui-gen/"+entry.id+".layout.vue'",
      'defineProps<{label:string}>()',
      '</script>',
      '<template><PageLayout><template #'+slot+'><button type="button">{{ label }}</button></template></PageLayout></template>',
    ].join('\n'))
  }
  writeFileSync(join(root,'index.html'), '<!doctype html><html><head><link rel="icon" href="data:,"></head><body><main id="app"></main><script type="module" src="/src/main.js"></script></body></html>')
  writeFileSync(join(root,'src/main.js'), [
    "import {createApp,h} from 'vue'",
    "import Inbox from './views/inbox.vue'",
    single ? "const View=Inbox" : "import Status from './views/status.vue'\nconst View = (location.hash.slice(1) || location.pathname)==='/status' ? Status : Inbox",
    "const label = import.meta.env.DEV ? document.documentElement.dataset.uiPreview : null",
    "createApp({render:()=>h(View,{label:label || 'ordinary'})}).mount('#app')",
    "const standalone = !window.__TAURI__ && !window.__TAURI_INTERNALS__ && !window.__TAURI_IPC__ && !window.opener && self === top",
    "const stubs = ['hostObjects','postMessage'].filter(key => key in (window.chrome?.webview || {}))",
    "document.documentElement.dataset.webviewStubs = stubs.join(',')",
    "document.title = !standalone ? 'probe:unverified' : stubs.length ? 'probe:stubs' : 'probe:isolated'",
  ].join('\n'))
  const options = {registry:join(repo,'registry/core/shared')}
  lock(root,options)
  build(root,options)
  assert.deepEqual(check(root,options).pending,[])
  return {
    root, home, bytes,
    config:{
      root, configFile:false, envFile:false, publicDir:false, logLevel:'error', cacheDir:join(tmp.path,'cache'),
      server:{host:'127.0.0.1',port:0,cors:false,watch:null,ws:false,hmr:false},
      // Only the known runtime dependency is pre-bundled; discovery stays off and no scan runs.
      optimizeDeps:{noDiscovery:true,include:['vue']},
      plugins:[uiManagerPreview({routing,fixtures:{inbox:states}}),vue()],
    },
  }
}
