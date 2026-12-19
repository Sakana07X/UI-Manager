import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createServer} from 'vite'
import vuePlugin from '@vitejs/plugin-vue'
import {compileStyle} from '@vue/compiler-sfc'
import {checkVue} from './playground.mjs'
import {materialSettings,materialTokens,settings,widgetConfig,widgetExport,motionExport,materialExport}
  from '../../apps/desktop/src/library/playground/settings.ts'

const read=file=>readFileSync(new URL('../../apps/desktop/src/library/playground/'+file,import.meta.url),'utf8')
const exportSurface=(origin,material)=>materialExport(origin,material,'dark',true,read('MaterialStage.vue'))
test('glass controls share bounded tokens with the CSS export and solid fallback',()=>{
  const material={...materialSettings({id:'glisse-backdrop'}),blur:44,radius:-1,opacity:5,highlight:160}
  const tokens=materialTokens(material)
  assert.equal(tokens['--highlight'],'100%')
  const {css}=exportSurface({name:'Glass',version:'1',license:'MIT'},material)
  assert.match(css,/--blur: 32px; --radius: 0px; --opacity: 20%/)
  assert.match(css,/@supports .*backdrop-filter/)
  const adjusted=materialTokens({...material,blur:0,radius:40,opacity:110,highlight:-1})
  assert.deepEqual(Object.values(adjusted).slice(-4),['0px','32px','100%','0%'])
})

test('all material presets export standalone specimens with their own palette and controls',()=>{
  const catalog=JSON.parse(read('../../../../../packages/design-knowledge/extended.json'))
  const entries=catalog.entries.filter(e=>['material','style'].includes(e.kind))
  assert.equal(entries.length,24)
  const categories=new Set()
  for(const entry of entries){
    const material=materialSettings(entry)
    categories.add(material.category)
    const {tokens,vue,css}=exportSurface(catalog.sources.find(s=>s.id===entry.sourceId),material)
    checkVue(vue)
    assert.ok(!vue.includes('defineProps') && vue.includes(JSON.stringify(material.variant)))
    assert.ok(css.includes(tokens) && vue.includes(tokens))
    for(const color of material.palette)assert.ok(tokens.includes(color))
    const glass=entry.kind==='material'||entry.id==='uupm-style-glassmorphism'
    for(const key of ['blur','opacity','highlight'])assert.equal(tokens.includes('--'+key+':'),glass)
    for(const key of ['border','shadow','density'])assert.equal(tokens.includes('--'+key+':'),!glass)
  }
  assert.deepEqual([...categories].sort(),['bold','data','flat','frost','liquid','oled','swiss'])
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

test('all pinned MIT widgets export offline scoped Vue and CSS with individual attribution',async t=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true},plugins:[vuePlugin()]})
  t.after(()=>vite.close())
  const {widgets}=await vite.ssrLoadModule('/apps/desktop/src/components/upstream/widgets/registry.ts')
  const notices=read('../../components/upstream/widgets/NOTICES.txt').replaceAll('\r','')
  assert.equal(new Set(widgets.map(w=>w.entry.id)).size,22)
  assert.equal(widgets.length,22)
  for(const widget of widgets){
    const {entry,motion,origin,key}=widget
    const moments=entry.sourceId==='ui-moments'
    const revision=moments?'a82d4693aa965034e676f0abf3bd4fcbdac8243c':'adbd2adde0a299a3956ea288fb444ec01891ca41'
    const path=entry.url.split(revision+'/')[1].split('#')[0]
    const author=moments?'观默 (Guanmo)':path.split('/')[1].split('_')[0]
    const license=read('../../../../../packages/design-knowledge/extensions/'+entry.sourceId+'/LICENSE.txt').replaceAll('\r','').trim()
    const {vue,css}=widgetExport(widget,widgetConfig(motion,motion.duration,true))
    assert.ok(notices.split('\n').some(line=>line.startsWith(entry.id+' ') && line.includes(author) && line.endsWith(path)))
    assert.equal(origin.license,'MIT')
    assert.ok(motion.duration>0 && motion.duration<=600)
    for(const token of [entry.id,path,author,revision,license]){
      assert.ok([notices,vue,css].every(value=>value.replaceAll('\r','').includes(token)),key+' '+token)
    }
    assert.doesNotMatch(vue+css,/https?:|url\s*\(|@import|v-html|innerHTML|eval\s*\(|import\s*\(|defineProps|from ['"]\./i)
    assert.ok(vue.includes('data-demo="'+key+'"') && css.includes('prefers-reduced-motion'))
    assert.ok(css.includes('--time: '+motion.duration+'ms') && css.includes('--amount: 12px'))
    assert.deepEqual(compileStyle({filename:'Widget.css',source:css,id:'widget'}).errors,[])
    checkVue(vue)
  }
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
  const {tokens,vue,css}=exportSurface(sources.get(entry.sourceId),{...materialSettings(entry),blur:28,radius:5,opacity:42})
  checkVue(vue)
  assert.match(css,/^\/\* Local demo .*Glisse .*MIT \*\//)
  kit.toggle(selection(entry,tokens))
  assert.ok(kit.has(entry.id))
  assert.equal(kit.items.value[0].kind,'style')
  assert.match(kit.exportBrief('en'),/--blur: 28px; --radius: 5px; --opacity: 42%; --highlight: 40%;\s+color-scheme: dark/)
  kit.toggle(selection(entry,tokens))
  assert.equal(kit.count.value,0)
  const bold=byId.get('uupm-style-brutalism')
  const tuned={...materialSettings(bold),density:'compact',shadow:17,border:6}
  const style=exportSurface(sources.get(bold.sourceId),tuned)
  kit.toggle(selection(bold,style.tokens))
  assert.ok(kit.has(bold.id))
  assert.match(kit.exportBrief('en'),/--border: 6px; --shadow: 17px; --density: 12px/)
  assert.doesNotMatch(kit.exportBrief('en'),/--blur:/)
})
