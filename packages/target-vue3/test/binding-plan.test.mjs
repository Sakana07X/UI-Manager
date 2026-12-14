import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { bindingPlan } from '../dist/binding-plan.js'
import { bindingStatus } from '../dist/scan.js'
import { pageLayout } from '../dist/index.js'

const sha = data => createHash('sha256').update(data).digest('hex')
const wrap = body => '<template>'+body+'</template>'
const setup = code => '<script setup lang="ts">'+code+'</script>'
function fixture(input=wrap('<main>Original content</main>'), id='about', view='app/pages/about.vue') {
  const page = {id,view,bindingPending:true,title:id,route:'/'+id,shellMode:'default',
    regions:{main:[{grid:'12',blocks:[{id:'content',span:12}]}]},overlays:[]}
  const body = pageLayout(page)+'\n'
  const hash = sha('<!-- ui-manager sha256:'+sha(body)+' -->\n'+body)
  return {page, input, nuxt:true, output:hash, record:hash}
}

function replay(data, result = bindingPlan(data)) {
  assert.equal(result.reason,'ok')
  const raw = Buffer.from(data.input)
  assert.equal(result.edits.length,3)
  let at = 0
  const parts = []
  for (const {startByte,text} of result.edits) {
    assert.ok(Number.isSafeInteger(startByte) && startByte>=at && startByte<=raw.length)
    assert.notEqual((raw[startByte] ?? 0) & 0xC0,0x80)
    assert.ok(Buffer.byteLength(text)<=512)
    parts.push(raw.subarray(at,startByte),Buffer.from(text))
    at=startByte
  }
  parts.push(raw.subarray(at))
  assert.deepEqual(Buffer.concat(parts.filter((_,i)=>i%2===0)),raw)
  const input = Buffer.concat(parts).toString('utf8')
  const updated = {...data,input}
  assert.equal(bindingStatus(updated).status,'bound')
  assert.deepEqual(bindingPlan(updated),{reason:'bound',edits:[]})
  return input
}

test('template-only and inline setup pages get exactly one #content, no style import or reformatted bytes',()=>{
  const plain=fixture()
  assert.equal(replay(plain),"<script setup>\nimport UiManagerLayout from '../../src/ui-gen/about.layout.vue';\n</script>\n"+
    wrap('<UiManagerLayout><template #content><main>Original content</main></template></UiManagerLayout>'))
  const styled='\uFEFF'+setup("\r\nimport { ref } from 'vue'\r\nconst title = ref('新生🎨')\r\n")+
    '\r\n'+wrap('\r\n  <section class="hero">中文🎨 {{ title }}</section>\r\n')+
    '\r\n<style scoped>.hero { color: red; }</style>\r\n'
  const result=replay(fixture(styled))
  assert.ok(result.startsWith('\uFEFF<script setup lang="ts">\r\nimport UiManagerLayout'))
  assert.ok(result.endsWith('</template>\r\n<style scoped>.hero { color: red; }</style>\r\n'))
  assert.doesNotMatch(result,/(?<!\r)\n|layout\.css|--ui-gap/)
  const global=wrap('<section class="hero">Hi</section>')+'<style>.hero{color:red}</style>'
  assert.ok(replay(fixture(global)).endsWith('<style>.hero{color:red}</style>'))
  const after=wrap('<article>先🎨 {{title}}</article>')+setup('const title: string="original"')
  assert.match(replay(fixture(after,'home','src/views/admin/Home.vue')), /from '\.\.\/\.\.\/ui-gen\/home.layout.vue';/)
  assert.match(replay(fixture('\uFEFF'+wrap('<main>Welcome</main>'),'home','App.vue')), /^\uFEFF<script setup>[\s\S]*from '\.\/src\/ui-gen\/home\.layout\.vue';/)
})

test('malformed syntax and uncertain or layout-sensitive source never get edits',()=>{
  for (const source of [
    '<template><div><section></section></template>',
    '<template><main></div></template>',
    setup('const title = ;')+wrap('<main/>'), wrap('<main>{{ 1 + }}</main>'),
  ]) assert.deepEqual(bindingPlan(fixture(source)),{reason:'syntax',edits:[]})
  for (const source of [
    wrap('<NuxtLayout><main/></NuxtLayout>'), wrap('<main/><aside/>'), wrap('text only'),
    wrap('<main v-pre>{{ unknown }}</main>'),wrap('<main>{{globalName}}</main>'),
    '<template v-if="show"><div/></template>', '<template :src="outside"><div/></template>',
    setup('const title = getData()')+wrap('<main>{{title}}</main>'),
    setup("import {ref as custom} from 'vue'")+wrap('<main/>'),
    setup("import type {ref} from 'vue'")+wrap('<main/>'),
    wrap('<main v-if="ok">ok</main>'),wrap('<main><div v-show="ok"/></main>'),
    wrap('<main style="grid-area:header">Home</main>'),
    wrap('<main/>')+'<style>.hero { order: 2 }</style>',
    wrap('<main/>')+'<style scoped>.hero { flex-grow: 1 }</style>',
    wrap('<main/>')+'<style scoped>.hero { grid-row-start: 2 }</style>',
    wrap('<div ref="root"/>'),wrap('<div v-bind="$attrs"/>'),wrap('<main><slot/></main>'),
    wrap('<div><OtherComponent /></div>'),wrap('<main>{{ $parent }}</main>'),
    wrap('<main><!-- <UiManagerLayout/> --></main>'),
    '<script>export default {}</script>'+wrap('<main/>'),
    '<script setup src="./foreign.js"></script>'+wrap('<main/>'),
    '<script setup lang="tsx">const x=1</script>'+wrap('<main/>'),
    setup('defineOptions({inheritAttrs:false})')+wrap('<main/>'),
    setup("import X from './unknown.js'")+wrap('<main/>'),
    setup('const a = 1 // suspect comment')+wrap('<main/>'),
    '<template src="./page.html"></template>', '<template lang="pug">main</template>',
    wrap('<main/>')+'<style scoped>.outside > main {color:red}</style>',
    wrap('<main/>')+'<style scoped>.hero {grid-area:header}</style>',
    wrap('<main/>')+'<style src="./outside.css"></style>',
    wrap('<main/>')+'<style lang="scss">$x: red;</style>',
    wrap('<main/>')+'<i18n>{}</i18n>', wrap('<div>'.repeat(70)+'</div>'.repeat(70)),
  ]) {
    const result=bindingPlan(fixture(source))
    assert.notEqual(result.reason,'ok',source)
    assert.deepEqual(result.edits,[])
  }
  assert.deepEqual(bindingPlan(fixture(wrap('<div>'.repeat(70)+'</div>'.repeat(70)))),{reason:'oversize',edits:[]})
  assert.deepEqual(bindingPlan(fixture(wrap('<NuxtLayout/>'))),{reason:'unsupported',edits:[]})
})

test('generated proofs, scope, ambiguous names, collisions and byte limits fail closed',()=>{
  const data=fixture()
  for (const key of ['output','record']) {
    assert.deepEqual(bindingPlan({...data,[key]:null}),{reason:'layout-missing',edits:[]})
    assert.deepEqual(bindingPlan({...data,[key]:'0'.repeat(64)}),{reason:'layout-mismatch',edits:[]})
  }
  for(const change of [{bindingPending:false},{id:"x';alert(1);//"},{view:'../App.vue'},
    {regions:{main:[{grid:'12',blocks:[{id:'different',span:12}]}]}},{overlays:[{id:'modal'}]}]) {
    assert.deepEqual(bindingPlan({...data,page:{...data.page,...change}}),{reason:'unsupported',edits:[]})
  }
  for(const input of [
    setup('const UiManagerLayout = 7')+wrap('<main/>'),
    setup("import OtherLayout from '../../src/ui-gen/other.layout.vue'")+wrap('<main/>'),
    wrap('<UiManagerLayout/>'),wrap('<main>{{UiManagerLayout}}</main>'),
  ]) assert.deepEqual(bindingPlan(fixture(input)),{reason:'conflict',edits:[]})
  for(const other of [fixture(undefined,'about','app/pages/other.vue'),fixture(undefined,'other','app/pages/ABOUT.vue')]) {
    assert.deepEqual(bindingPlan([data,other]),[{reason:'conflict',edits:[]},{reason:'conflict',edits:[]}])
  }
  assert.deepEqual(bindingPlan(fixture(wrap('<main>'+'中'.repeat(88000)+'</main>'))),{reason:'oversize',edits:[]})
  assert.deepEqual(bindingPlan(fixture(wrap('<main>'+'x'.repeat(262080)+'</main>'))),{reason:'oversize',edits:[]})
})

const cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url))
function planCLI(input) {
  return spawnSync(process.execPath,[cli,'binding-plan'],{input,encoding:'utf8',windowsHide:true,timeout:30000})
}
test('bounded stdin classifies 71 pages independently; no original source, diagnostics or paths echoed',()=>{
  const items=Array.from({length:71},(_,i)=>fixture(
    setup("const title='PRIVATE_a7c3'")+wrap('<main>{{ title }}</main>'),'p'+i,'app/pages/a/p'+i+'.vue'))
  items[0].input=setup("import KnownLayout from '~~/src/ui-gen/p0.layout.vue'")+
    wrap('<KnownLayout><template #content><div/></template></KnownLayout>')
  items[1].input=wrap('<div><p>PRIVATE_a7c3</p>')
  items[2].input=setup("throw new Error('PRIVATE_a7c3')")+wrap('<div/>')
  const batch=planCLI(JSON.stringify(items))
  assert.equal(batch.status,0,batch.stderr)
  assert.doesNotMatch(batch.stdout+batch.stderr,/PRIVATE_a7c3|app\/pages|KnownLayout/)
  const results=JSON.parse(batch.stdout)
  assert.equal(results.length,71)
  assert.deepEqual(results.slice(0,3).map(r=>r.reason),['bound','syntax','unsupported'])
  assert.equal(results.filter(r=>r.reason==='ok').length,68)
  replay(items[70],results[70])
  const single=planCLI(JSON.stringify(items[70]))
  assert.deepEqual(JSON.parse(single.stdout),results[70])
  for(const bad of ['[]','{"private":"PRIVATE_a7c3",',JSON.stringify(Array(101).fill({})), ' '.repeat(8*1024*1024)+'[]']) {
    const invalid=planCLI(bad)
    assert.notEqual(invalid.status,0)
    assert.doesNotMatch(invalid.stderr+invalid.stdout,/PRIVATE_a7c3/)
    assert.match(invalid.stderr,/Invalid binding-plan request/)
  }
})

test('71 distinct pages: 70 eligible and one already bound; repeated scans cannot nest wrappers',()=>{
  const items=Array.from({length:71},(_,i)=>fixture(
    wrap('<main>页面 '+i+'</main>'),'p'+i,'app/pages/p'+i+'.vue'))
  const existing=setup("import KnownLayout from '~~/src/ui-gen/p0.layout.vue'")+
    wrap('<KnownLayout><template #content><main>已绑定</main></template></KnownLayout>')
  items[0].input=existing
  const plans=bindingPlan(items)
  assert.equal(plans.length,71)
  assert.deepEqual(plans[0],{reason:'bound',edits:[]})
  assert.equal(plans.filter(p=>p.reason==='ok').length,70)
  const replayed=items.map((data,i)=>i===0?data:{...data,input:replay(data,plans[i])})
  assert.deepEqual(bindingPlan(replayed),Array.from({length:71},()=>({reason:'bound',edits:[]})))
  assert.equal(replayed[0].input,existing)
})

test('generated id and relative imports remain tied to the exact selected Vue or Nuxt entry',()=>{
  for (const [view,id,path] of [
    ['App.vue','app','./src/ui-gen/app.layout.vue'],
    ['src/App.vue','app','./ui-gen/app.layout.vue'],
    ['src/pages/a/index.vue','a-index','../../ui-gen/a-index.layout.vue'],
    ['app/pages/a/index.vue','a-index','../../../src/ui-gen/a-index.layout.vue'],
    ['app/pages/about.vue','about','../../src/ui-gen/about.layout.vue'],
  ]) {
    const data={...fixture(undefined,id,view),nuxt:view.startsWith('app/')}
    const result=replay(data)
    assert.ok(result.includes("import UiManagerLayout from '"+path+"';"),view)
    const changedId={...data,page:{...data.page,id:'another-page'}}
    assert.deepEqual(bindingPlan(changedId),{reason:'layout-mismatch',edits:[]})
  }
})

test('binding status reports only bounded file coordinates and stable issue IDs, no source or parser text',()=>{
  const body=wrap('<main>PRIVATE_MARKER</main>')
  const imported=replay(fixture(body))
  const cases=[
    ['<template>\r\n  <div>PRIVATE_MARKER\r\n</template>','syntax','missing-end-tag',2,3],
    ['<script setup lang="ts">\nconst name = ;\n</script>\n'+body,'syntax','invalid-script',2,14],
    [wrap('<main>{{ 1 + }}</main>'),'syntax','invalid-template'],
    ['<template src="./PRIVATE_MARKER.html"></template>','unsupported','unsupported-block'],
    [imported.replace('#content','#[name]'),'unsupported','dynamic-slot'],
    [imported.replace('about.layout','other.layout'),'import','wrong-import',2,29],
    [imported.replace('#content','#wrong'),'slots','slot-mismatch',4,11],
  ]
  for(const [source,reason,issue,line,column] of cases){
    const row=bindingStatus(fixture(source))
    assert.equal(row.status,'pending',JSON.stringify(row))
    assert.equal(row.reason,reason,JSON.stringify(row))
    assert.equal(row.issue,issue,JSON.stringify(row))
    assert.equal(row.runtimeVerified,false)
    assert.equal(row.scope,'page')
    if(line) assert.deepEqual([row.line,row.column],[line,column],JSON.stringify(row))
    assert.equal(Object.hasOwn(row,'line'),Object.hasOwn(row,'column'))
    if(row.line) assert.ok(row.line<=source.split('\n').length && row.column>0)
    assert.doesNotMatch(JSON.stringify(row),/PRIVATE_MARKER|SyntaxError|other\.layout|<template|[A-Z]:[\\/]/)
  }
  const invalid=spawnSync(process.execPath,[cli,'binding-status'],{
    input:'{"input":"PRIVATE_MARKER",!}',windowsHide:true,timeout:30000,encoding:'utf8',
  })
  assert.equal(invalid.status,1)
  assert.equal(invalid.stderr.trim(),'Cannot inspect page binding')
  assert.equal(invalid.stdout,'')
})
