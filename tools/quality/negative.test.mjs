import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {compileTemplate} from '@vue/compiler-sfc'
import {validateAssets,validateSources} from '../../schemas/validate.mjs'
import {assertPackBudget,proofs,verifyBytes,verifyCatalog} from './payload.mjs'

const load=file=>JSON.parse(readFileSync(new URL('../../'+file,import.meta.url)))
const valid=load('schemas/fixtures/asset.valid.json')
const source={number:1,id:'test',name:'local',url:'https://example.invalid/',level:'L1',adapter:'none',fetch:false}
const policy=item=>validateSources({schemaVersion:1,sources:[item]})
const fails=(code,fn)=>assert.throws(fn,e=>e.code===code)
test('missing asset credit',()=>fails('MISSING_ATTRIBUTION',()=>validateAssets([{...valid,provenance:[]}])) )
test('restricted template',()=>fails('RESTRICTED_PATH',()=>policy({...source,allowPaths:['skills/scrolltide-ai-studio/library/test.vue']})))
test('reference-only source fetch',()=>{
  for(const level of ['L3','L4']){
    const restricted={...source,level,verification:'excluded'}
    policy(restricted)
    fails('RESTRICTED_SOURCE',()=>policy({...restricted,fetch:true}))
  }
})
test('missing dependency reference',()=>fails('INVALID_ASSET_REFERENCE',()=>validateAssets([{...valid,dependencies:['absent']}])) )
test('broken Vue expression',()=>{
  const compile=source=>compileTemplate({source,id:'fixture',filename:'Fixture.vue'}).errors
  assert.equal(compile('<p>{{ title }}</p>').length,0)
  assert(compile('<p>{{ title + }}</p>').some(e=>/expression/i.test(e.message)))
})
test('oversized optional package',()=>{
  assertPackBudget(1500000)
  assert.throws(()=>assertPackBudget(1500001),/Package budget/)
})
test('duplicate asset ID',()=>fails('DUPLICATE_ASSET_ID',()=>validateAssets([valid,valid])))
test('private metadata, raw lock and extra catalog row never ship',()=>{
  assert.equal(proofs().length,4)
  const data=load('apps/desktop/src/assets/source-index.json')
  verifyCatalog(data)
  data.sources.push({...data.sources[0]})
  assert.throws(()=>verifyCatalog(data),/Only the four/)
  for(const encoding of ['utf8','utf16le']){
    for(const bad of ['{"verificationScope":"raw lock"}','{"excludePaths":["x"]}',JSON.stringify(data)]){
      assert.throws(()=>verifyBytes(Buffer.from(bad,encoding),'probe'),/metadata|source table/)
    }
  }
})
