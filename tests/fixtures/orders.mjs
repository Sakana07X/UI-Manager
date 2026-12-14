import {build} from 'vite'
import vue from '@vitejs/plugin-vue'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,lstatSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
export const root=fileURLToPath(new URL('../../',import.meta.url))
export function notices(packages){
  return packages.map(name=>{
    const text=readFileSync(join(root,'node_modules',name,'LICENSE'),'utf8')
      .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    return '<template data-license="'+name+'"><pre>'+text+'</pre></template>'
  }).join('')
}



const example=join(root,'packages/target-vue3/example')
export async function ordersPage(){
  // Only this fixed, precompiled sample is served. Its symbols remain in the
  // document so the sandbox needs no arbitrary file or network permissions.
  const icons=readFileSync(join(example,'src/ui-gen/icons-sprite.svg'),'utf8')
  assert(!/<(?:script|foreignObject|image|style)\b|\son\w+=|(?:xlink:)?href=/i.test(icons))
  const inlineIcons={
    name:'inline-sample-symbols',enforce:'pre',
    transform(code,id){
      if(id===join(example,'src/views/OrdersView.vue').replaceAll('\\','/')){
        assert(code.includes('<table v-if="results.length">'))
        return code.replace(' autofocus','')
          .replace('<table v-if="results.length">',`<p v-if="route.query['ui-preview']==='loading'" role="status">正在读取订单…</p>
        <p v-else-if="route.query['ui-preview']==='error'" role="alert">订单加载失败，请稍后重试。</p>
        <table v-else-if="results.length && route.query['ui-preview']!=='empty'">`)
          .replace('{{ order.client }}',`{{ route.query['ui-preview']==='long'?order.client.repeat(12):order.client }}`)
      }
      if(id!==join(example,'src/components/UiIcon.vue').replaceAll('\\','/'))return
      const marker="import sprite from '../ui-gen/icons-sprite.svg?no-inline'"
      assert(code.includes(marker),'Unexpected icon source')
      return code.replace(marker,"const sprite = ''")
    },
  }
  const result=await build({configFile:false,root:example,base:'./',publicDir:false,logLevel:'error',plugins:[inlineIcons,vue()],
    build:{write:false,sourcemap:false,cssCodeSplit:false,target:'es2022',rollupOptions:{input:join(example,'src/main.ts')}}})
  const js=result.output.filter(f=>f.type==='chunk')
  const styles=result.output.filter(f=>f.type==='asset'&&f.fileName.endsWith('.css'))
  assert(js.length===1&&styles.length===1&&result.output.length===2,'Orders preview must be self-contained')
  const announce=`
    ;(()=>{
      let known=''
      function notify(slot) {
        const pageId=document.querySelector('[data-page]')?.dataset.page
        if(!['orders-list','order-detail'].includes(pageId))return
        if(slot||known!==pageId){
          parent.postMessage({type:'ui-manager:sample',pageId,slot},'*')
          known=pageId
        }
      }
      const observer=new MutationObserver(()=>notify())
      observer.observe(document.getElementById('app'),{childList:true,subtree:true})
      document.addEventListener('click',event=>{
        const slot=event.target.closest('[data-slot]')?.dataset.slot
        if(['toolbar','orders-count','revenue','pending','order-table'].includes(slot))notify(slot)
      },true)
      notify()
    })()`
  const script=(js[0].code+announce).replace(/<\/script/gi,'<\\/script')
  const css=styles[0].source.toString()
  assert(!/<\/style/i.test(css))
  const hash=createHash('sha256').update(script).digest('base64')
  const policy="default-src 'none'; script-src 'sha256-"+hash+"'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'"
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>订单工作台</title><style>'+css+'</style></head>'+
    '<body>'+notices(['vue','vue-router'])+'<div hidden>'+icons+'</div><div id="app"></div><script type="module">'+script+'</script></body></html>'
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const dir=join(root,'target/orders-preview')
  const out=join(dir,'index.html')
  for(const path of [join(root,'target'),dir,out])if(existsSync(path))assert(!lstatSync(path).isSymbolicLink())
  const html=await ordersPage()
  mkdirSync(dir,{recursive:true})
  writeFileSync(out,html)
  console.log('orders-preview/index.html',Buffer.byteLength(html),'bytes')
}
