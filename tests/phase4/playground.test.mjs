import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createServer} from 'vite'
import {checkVue} from './playground.mjs'
import {materialCss,materialSettings,materialTokens,settings,widgetConfig,motionExport,materialExport}
  from '../../apps/desktop/src/library/playground/settings.ts'

test('material controls share bounded tokens with the CSS export and solid fallback',()=>{
  const material=materialSettings({blur:44,radius:-1,opacity:5})
  assert.deepEqual(materialTokens(material),{'--blur':'32px','--radius':'0px','--opacity':'20%'})
  assert.deepEqual(materialSettings({blur:0,radius:40,opacity:110}),{blur:0,radius:32,opacity:100})
  const css=materialCss(material)
  assert.match(css,/--blur: 32px; --radius: 0px; --opacity: 20%/)
  assert.match(css,/@supports .*backdrop-filter/)
})

test('motion presets keep source timing within preview bounds and accept only known curves',()=>{
  const sample=(duration,easing)=>settings({id:'drawer',timing:{duration,easing}},false)
  assert.equal(sample('40–100ms','linear').duration,70)
  assert.equal(sample('80ms / 180ms','ease').duration,80)
  assert.equal(sample('700ms','none').duration,600)
  assert.equal(sample('20ms','unknown').duration,40)
  assert.equal(sample('120ms','url(example)').easing,'ease-out')
})

test('motion exports compile standalone with bounded reference credits and preview variables',()=>{
  const read=file=>readFileSync(new URL('../../apps/desktop/src/library/playground/'+file,import.meta.url),'utf8')
  const source=read('PlayableWidget.vue'), styles=read('index.css')
  const config=widgetConfig(settings({id:'drawer'},false),1067,true)
  const origin={name:'Motion for Vue',version:'2.14.0',license:'MIT'}
  const {vue,css}=motionExport(origin,config,source,styles)
  assert.ok(vue.startsWith('<!-- Local demo by UI-Manager · Upstream reference: Motion for Vue · 2.14.0 · MIT -->'))
  assert.ok(css.startsWith('/* Local demo by UI-Manager · Upstream reference: Motion for Vue · 2.14.0 · MIT */'))
  assert.ok(css.includes('--time: 1067ms') && css.includes('--scale: 1.06') && css.includes('--dim: 0.78'))
  assert.ok(vue.includes('"duration":1067') && !vue.includes('defineProps') && !vue.includes('./index.css'))
  checkVue(vue)
  const hostile={name:'*/ injected /*',version:'--> <script>',license:'/private/secret'}
  const invalid=motionExport(hostile,config,source,styles)
  assert.doesNotMatch(invalid.css+invalid.vue,/injected|secret|<script>/)
  checkVue(invalid.vue)
})

test('material selection stores the chosen surface and tokens in the design kit',async t=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true},plugins:[{name:'preferences',load(id){
      if(id.endsWith('/preferences.ts'))return 'export const t = zh => zh'
    }}]})
  t.after(()=>vite.close())
  const storage=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  globalThis.window={}
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>null,setItem:()=>{}}})
  t.after(()=>{
    delete globalThis.window
    if(storage)Object.defineProperty(globalThis,'localStorage',storage)
    else delete globalThis.localStorage
  })
  const {useDesignKit,selection}=await vite.ssrLoadModule('/apps/desktop/src/library/kit/useDesignKit.ts')
  const {byId,sources}=await vite.ssrLoadModule('/apps/desktop/src/components/references.ts')
  const entry=byId.get('glisse-backdrop'),kit=useDesignKit()
  const {tokens,vue,css}=materialExport(sources.get(entry.sourceId),{blur:28,radius:5,opacity:42},'dark')
  checkVue(vue)
  assert.match(css,/^\/\* Local demo .*Glisse .*MIT \*\//)
  kit.toggle(selection(entry,tokens))
  assert.ok(kit.has(entry.id))
  assert.equal(kit.items.value[0].kind,'style')
  assert.match(kit.exportBrief('en'),/--blur: 28px; --radius: 5px; --opacity: 42%;\s+color-scheme: dark/)
  kit.toggle(selection(entry,tokens))
  assert.equal(kit.count.value,0)
})
