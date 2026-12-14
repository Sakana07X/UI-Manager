import {createHash} from 'node:crypto'
import {dirname, join} from 'node:path'
import {copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {lock} from '../../packages/target-vue3/dist/index.js'

export const root = fileURLToPath(new URL('../../', import.meta.url))
const example = join(root, 'packages/target-vue3/example')
export const scenarios = [
  {page:'orders-list', original:example, preserve:'create-order drawer and order-detail route', first:'orders-count'},
  {page:'knowledge', shell:'app-workspace', slots:['contents','article','related'], title:'知识库',
    preserve:'article anchor', first:'article', markup:['<a href="#article">目录</a>','<article id="article">正文</article>','<aside>相关文档</aside>']},
  {page:'saas', shell:'product-landing', slots:['examples','signup','features'], title:'产品页',
    preserve:'signup link', first:'signup', markup:['<p>客户案例</p>','<a href="/register">注册</a>','<p>功能</p>']},
  {page:'product', shell:'mobile-webapp', slots:['gallery','summary','purchase'], title:'商品详情',
    preserve:'purchase dialog', first:'summary', markup:['<p>商品相册</p>','<article>商品摘要</article>','<button type="button" @click="open">购买</button>'], overlay:'cart'},
  {page:'complex-form', shell:'app-workspace', slots:['fields','errors','submit'], title:'复杂表单',
    preserve:'confirmation dialog', first:'errors', markup:['<label>名称<input name="title" required></label>','<p role="status">校验摘要</p>','<button type="button" @click="open">确认</button>'], overlay:'confirm'},
]
export const desktop = {page:'connect', original:join(root, 'apps/desktop'), preserve:'connection center and source files'}
export const json = path => JSON.parse(readFileSync(path,'utf8'))
export const save = (path,data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
export const hash = input => createHash('sha256').update(input).digest('hex')

function tree(folder, prefix='') {
  if (lstatSync(folder).isSymbolicLink()) throw Error('Symlink outside evaluation fixture')
  return readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(item => {
    if (item.isSymbolicLink()) throw Error('Symlink outside evaluation fixture')
    if (item.isDirectory()) return tree(join(folder,item.name), prefix + item.name + '/')
    if (!item.isFile()) throw Error('Unexpected fixture input')
    return [prefix+item.name]
  })
}
function copy(src,dest,name){
  const path=join(src,name)
  if (!lstatSync(path).isFile()) throw Error('Not a fixture file: '+name)
  mkdirSync(dirname(join(dest,name)),{recursive:true})
  copyFileSync(path,join(dest,name))
}
export function snapshot(dir, generated=false){
  const folder=join(dir,'src')
  const files=tree(folder).filter(n=>n.startsWith('ui-gen/')===generated)
  return Object.fromEntries(files.map(n=>[n,hash(readFileSync(join(folder,n)))]))
}

function synthesize(dir, spec) {
  const project=json(join(example,'.ui-manager.json'))
  const {page,slots,title,shell,markup,overlay}=spec
  project.projectName=page
  project.appShell={blueprint:shell,navigation:[{id:'main',label:title,route:'/'+page}],persistentSlots:[]}
  project.routeTransitions.overrides=[]
  const rows=slots.map(id=>({grid:'12',blocks:[{id,span:12,component:'ui-card'}]}))
  if (overlay) {
    rows[2].blocks[0].component='ui-button'
    rows[2].blocks[0].interactions=[{trigger:'click',target:'overlay:'+overlay}]
  }
  project.pages=[{id:page,route:'/'+page,view:'src/views/Example.vue',title,shellMode:'default',
    regions:{main:rows},overlays:overlay?[{id:overlay,component:'ui-drawer'}]:[]}]
  save(join(dir,'.ui-manager.json'),project)
  const view=['<script setup lang="ts">', "import PageLayout from '../ui-gen/"+page+".layout.vue'"]
  if(overlay) view.push("import {ref} from 'vue'","const modal=ref<HTMLDialogElement>()","function open(){modal.value?.showModal()}")
  view.push('</script>','<template><PageLayout>')
  slots.forEach((s,i)=>view.push('<template #'+s+'>'+markup[i]+'</template>'))
  if(overlay) view.push('<template #'+overlay+'><dialog ref="modal"><form method="dialog"><button type="submit">关闭</button></form></dialog></template>')
  view.push('</PageLayout></template>')
  mkdirSync(join(dir,'src/views'),{recursive:true})
  writeFileSync(join(dir,'src/views/Example.vue'),view.join('\n')+'\n')
  copy(example,dir,'tsconfig.json')
  lock(dir)
}

export function prepare(dir,spec){
  mkdirSync(dir,{recursive:true})
  if (readdirSync(dir).length) throw Error('Fixture must be empty')
  if (!spec.original) return synthesize(dir,spec)
  for(const name of ['.ui-manager.json','.ui-manager/lock.json','tsconfig.json','index.html']) copy(spec.original,dir,name)
  for(const name of tree(join(spec.original,'src'))){
    if(!name.startsWith('ui-gen/')) copy(spec.original,dir,'src/'+name)
  }
}
export function reorder(dir, spec){
  const path=join(dir,'.ui-manager.json'), project=json(path)
  const rows=project.pages.find(p=>p.id===spec.page).regions.main
  const first=rows.shift()
  rows.splice(1,0,first)
  if(rows[0].blocks[0].id!==spec.first) throw Error('Unexpected fixture: '+spec.page)
  save(path,project)
}
