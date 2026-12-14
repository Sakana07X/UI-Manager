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
    assert(selected.length>0,id)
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
  const restricted=manifest('scrolltide-skill')
  restricted.files[0].path='skills/scrolltide-ai-studio/library/INDEX.md'
  assert.throws(()=>validateExtension('scrolltide-skill',restricted),/Disallowed/)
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
