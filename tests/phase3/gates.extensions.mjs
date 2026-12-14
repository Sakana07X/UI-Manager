import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {basename,dirname,join,resolve,sep} from 'node:path'
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {withBrowser} from '../../tools/quality/browser.mjs'
import {root} from '../../tools/packager/release.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
function installed(base,id){
  const dir=join(base,'node_modules',id)
  assert(!lstatSync(dir).isSymbolicLink()&&realpathSync(dir).startsWith(base+sep),'Expected real consumer dependency '+id)
  const spec=read(join(dir,'package.json'))
  const entry=spec.exports['.']
  const file=resolve(dir,typeof entry==='string'?entry:entry.import)
  assert(realpathSync(file).startsWith(realpathSync(dir)+sep))
  return import(pathToFileURL(file).href)
}

// Only the test host creates the extension files. The brief can select a slot,
// never provide executable source or a module path.
export async function verifyExtensions(ordersRoot){
  const base=realpathSync(ordersRoot)
  const target=realpathSync(join(root,'target'))
  const packages=join(target,'packages')
  assert([packages,join(packages,'phase4'),join(target,'desktop-native/work/windows-stage-test/companion')].includes(dirname(dirname(base))),'Not a controlled install root')
  assert(/^consumer-[A-Za-z0-9_-]+$/.test(basename(dirname(base)))&&basename(base)==='orders','Expected isolated installed-package fixture')
  const [compiler,vite,plugin]=await Promise.all(['@ui-manager/target-vue3','vite','@vitejs/plugin-vue'].map(id=>installed(base,id)))
  const dir=mkdtempSync(join(base,'extension-'))
  const path=name=>join(dir,name)
  function put(name,text){
    mkdirSync(dirname(path(name)),{recursive:true})
    writeFileSync(path(name),text)
  }
  try{
    const cfg=read(join(base,'.ui-manager.json'))
    const row=(a,b)=>({grid:'6+6',blocks:[a,b].map(([id,component])=>({id,span:6,component}))})
    cfg.appShell.navigation=[{id:'home',label:'库存',route:'/stock'}]
    cfg.pages=[{id:'stock',title:'库存',route:'/stock',shellMode:'default',view:'src/views/Stock.vue',overlays:[],
      regions:{main:[row(['edit','ui-button'],['quantity','custom-meter']),row(['summary','ui-card'],['orders','ui-toggle'])]}}]
    cfg.routeTransitions.overrides=[]
    put('.ui-manager.json',JSON.stringify(cfg))
    put('src/model.ts',"export const sku='JP-1042'\n")
    put('src/components/LocalMeter.vue',`<script setup lang="ts">
defineProps<{quantity:number}>()
</script>
<template><output data-testid="level">库存 {{quantity}}</output></template>`)
    put('src/components/LocalButton.vue',`<script setup lang="ts">
defineEmits<{click:[]}>()
</script>
<template><button type="button" data-local="true" @click="$emit('click')">本地 · <slot/></button></template>`)
    put('src/views/Stock.vue',`<script setup lang="ts">
import {ref} from 'vue'
import StockLayout from '../ui-gen/stock.layout.vue'
import {controls} from '../controls'
import {sku} from '../model'
const quantity=ref(2)
const restricted=ref(false)
</script>
<template>
  <StockLayout>
    <template #edit><component :is="controls['ui-button']" @click="quantity++">补货</component></template>
    <template #quantity><component :is="controls['custom-meter']" :quantity="quantity"/></template>
    <template #summary><component :is="controls['ui-card']" title="商品">{{sku}}</component></template>
    <template #orders><component :is="controls['ui-toggle']" v-model="restricted" label="只显示缺货"/></template>
  </StockLayout>
</template>`)
    put('src/entry.ts',`import {createApp} from 'vue'
import Stock from './views/Stock.vue'
import './ui-gen/tokens.css'
import '@ui-manager/components/style.css'
createApp(Stock).mount('#stock')`)
    const controlMap=(local)=>`import { createComponentMap } from '@ui-manager/components/catalog'
import LocalMeter from './components/LocalMeter.vue'
${local?"import LocalButton from './components/LocalButton.vue'":''}
export const controls = createComponentMap({'custom-meter':LocalMeter${local?",'ui-button':LocalButton":''}})`
    put('src/controls.ts',controlMap(false))
    await compiler.lock(dir)
    const stable=()=>['.ui-manager.json','.ui-manager/lock.json','src/views/Stock.vue','src/model.ts','src/components/LocalMeter.vue',
      'src/components/LocalButton.vue','src/entry.ts'].map(name=>digest(path(name)))
    const inputs=stable()
    let generated
    await withBrowser(async page=>{
      for(const local of [false,true]){
        if(local)put('src/controls.ts',controlMap(true))
        const result=await compiler.build(dir)
        if(local) assert.deepEqual(result.changed,[],'Changing a component mapping must not rewrite layout')
        await compiler.check(dir)
        const layout=digest(path('src/ui-gen/stock.layout.vue'))
        if(local)assert.equal(layout,generated)
        generated=layout
        assert.deepEqual(stable(),inputs)
        const bundle=await vite.build({configFile:false,root:dir,publicDir:false,logLevel:'error',plugins:[plugin.default()],
          build:{write:false,cssCodeSplit:false,rollupOptions:{input:path('src/entry.ts')}}})
        const scripts=bundle.output.filter(o=>o.type==='chunk')
        assert.equal(scripts.length,1)
        const css=bundle.output.filter(o=>o.type==='asset'&&o.fileName.endsWith('.css')).map(o=>o.source).join('\n')
        assert(css.length)
        await page.setContent('<!doctype html><html lang="zh"><head><style>'+css+'</style></head><body><main id="stock"></main></body></html>')
        await page.addScriptTag({type:'module',content:scripts[0].code})
        const button=page.getByRole('button',{name:local?'本地 · 补货':'补货',exact:true})
        await button.waitFor()
        assert.equal(await button.getAttribute('data-local'),local?'true':null)
        const level=page.getByTestId('level')
        assert.equal(await level.innerText(),'库存 2')
        const toggle=page.getByRole('switch',{name:'只显示缺货'})
        await toggle.click()
        await button.click()
        assert.equal(await level.innerText(),'库存 3')
        assert(await toggle.isChecked())
        assert.match(await page.locator('[data-slot="summary"]').innerText(),/JP-1042/)
      }
    })
    console.log('Installed extensions: LocalMeter slot, LocalButton override, stable card, toggle, business files and layout')
  }finally{
    if(dirname(realpathSync(dir))===base&&/^extension-[A-Za-z0-9]{6}$/.test(basename(dir))){
      rmSync(dir,{recursive:true,maxRetries:3})
    }
  }
}
