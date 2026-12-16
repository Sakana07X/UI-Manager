import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { verifiedExtensions, validateExtension } from '../../tools/knowledge/extensions.mjs'

const root=new URL('../../packages/design-knowledge/',import.meta.url)
const read=name=>JSON.parse(readFileSync(new URL(name,root)))
const data=() => read('extended.json')
const manifest=id=>read('extensions/'+id+'/manifest.json')

test('every accepted source contributes traceable, non-executable records to one shared catalog',()=>{
  const base=read('catalog.json')
  const all=data()
  const entries=verifiedExtensions()
  assert.equal(entries.filter(([p])=>p.endsWith('extended.json')).length,1)
  assert(!entries.some(([p])=>/(?:manifest|evidence)\.json|\.m?js$|\.csv$|\.tsv$/.test(p)))
  assert.deepEqual(all.entries.slice(0,base.entries.length),base.entries)
  assert.equal(all.sources.length,20)
  assert.equal(new Set(all.sources.map(v=>v.id)).size,all.sources.length)
  const extras=all.entries.slice(base.entries.length)
  for (const {id} of all.sources) {
    const src=manifest(id)
    const selected=extras.filter(row=>row.sourceId===id)
    assert(selected.some(entry=>entry.appliesTo.length>0),id)
    assert.deepEqual(selected,src.entries)
    for(const file of ['LICENSE.txt','NOTICE.md',...(src.noticePath?['UPSTREAM-NOTICE.txt']:[])]) {
      assert(entries.some(([p])=>p.endsWith('/'+id+'/'+file)),file)
    }
  }
  const scenarios=base.entries.filter(r=>r.kind==='scenario').map(r=>r.id)
  assert(extras.every(e=>e.appliesTo.every(id=>scenarios.includes(id))))
  assert(extras.some(v=>v.sections?.length && v.sourceId==='meta-astryx'))
  assert(extras.some(v=>v.timing && v.sourceId==='ui-ux-pro-max'))
  assert(extras.some(v=>v.kind==='interaction' && v.sourceId==='lucian-uxui'))
  assert(extras.some(v=>v.kind==='review' && v.sourceId==='ui-polish'))
  for (const src of all.sources) {
    assert(src.author && src.licensePath && src.coverage.zh && src.coverage.en)
    assert(!src.coverage.zh.includes('。。'))
  }
})

test('multi-source comparisons retain depth, layout geometry and motion timing',()=>{
  const minimum={
    'reka-ui':12,'uiverse-galaxy':10,'ui-moments':7,'meta-astryx':7,
    'motion-v':8,'animation-handbook':8,'bilal-liquid-glass':5,glisse:5,
    'sakuga-vfx':4,'kubai-icons-vue':4,pixelfx:4,'ui-polish':7,unslop:5,
    'apple-design-skill':5,'stitch-skills':5,'scrolltide-skill':4
  }
  for(const [id,count] of Object.entries(minimum)){
    const {entries}=manifest(id)
    assert(entries.length>=count,id)
    assert(entries.every(e=>e.url.endsWith('/'+e.sourceKey)),id)
    assert(entries.every(e=>e.kind!=='motion'||e.timing),id)
  }
  for(const entry of manifest('meta-astryx').entries){
    assert.equal(entry.kind,'layout')
    assert.equal(entry.geometry.length,entry.sections.length)
    assert.equal(new Set(entry.geometry.map(box=>box.key)).size,entry.sections.length)
  }
})

test('selected interaction examples preserve original authors and file boundaries',()=>{
  const notice=readFileSync(new URL('extensions/uiverse-galaxy/NOTICE.md',root),'utf8')
  for(const entry of manifest('uiverse-galaxy').entries){
    const [,author]=entry.sourceKey.match(/^[\w-]+\/([\w-]+)_[-\w]+\.html#L/)
    assert(notice.includes(author) && notice.includes(entry.url),entry.id)
  }
  const moments=manifest('ui-moments')
  assert(moments.files.every(f=>f.path==='CREDITS.md'||f.path.startsWith('gallery/originals/')))
  assert(manifest('reka-ui').files.every(f=>/^docs\/content\/docs\/components\/[a-z-]+\.md$/.test(f.path)))
})

test('reject unverifiable sources, locators, scope and non-data fields',()=>{
  for (const mutate of [
    m=>m.source.ref='f'.repeat(40),
    m=>m.source.url='https://example.invalid',
    m=>m.source.license='not-a-license',
    m=>m.files[0].path='../outside',
    m=>m.entries[0].url+='/main',
    m=>m.entries[0].sourceId='unverified',
    m=>m.entries[0].appliesTo=['uupm-scenario-9999'],
    m=>m.entries.push(m.entries[0]),
    m=>m.entries[0].script='not-data',
    m=>m.entries[0].title.zh='',
    m=>m.entries[0].recommendation.en='https://private.invalid',
  ]) {
    const m=manifest('lucian-uxui')
    mutate(m)
    assert.throws(()=>validateExtension('lucian-uxui',m))
  }
  for(const [id,path] of [
    ['scrolltide-skill','skills/scrolltide-ai-studio/library/INDEX.md'],
    ['ui-moments','gallery/fluent-ui/index.html'],
    ['ui-moments','gallery/astryx/README.md'],
    ['kubai-icons-vue','LICENSING.md'],
    ['apple-design-skill','references/hig/buttons.md']
  ]){
    const restricted=manifest(id)
    restricted.files[0].path=path
    assert.throws(()=>validateExtension(id,restricted),/Disallowed/)
  }
})

test('Emil design guidance accepts only reviewed Web files',()=>{
  const id='emil-design-skills'
  const m=manifest(id)
  validateExtension(id,m)
  assert.equal(m.entries.length,20)
  assert(m.entries.every(e=>e.appliesTo.length && (e.kind!=='motion'||e.timing)))
  for(const path of [
    '.plugin/icon.png','.plugin/plugin.json','skills/write-swift/SKILL.md',
    'skills/animate-expo/SKILL.md','skills/mobile-native/SKILL.md','skills/ask-sonner/SKILL.md',
    'skills/ask-emil/SKILL.md','skills/prototype/SKILL.md','skills/gestures/example.tsx',
    'skills/review-animations/SKILL.md','skills/break-ui/OTHER.md','README.md'
  ]){
    const files=[...m.files,{path,sha256:'0'.repeat(64)}]
    assert.throws(()=>validateExtension(id,{...m,files}),/Disallowed path|Unsafe relative path/,path)
  }
})
