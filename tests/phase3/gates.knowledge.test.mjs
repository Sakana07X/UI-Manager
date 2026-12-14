import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {root,tree} from '../../tools/packager/release.mjs'
import {checkEmbeddedDesign,design,designInputs,assertExactInputs,verifyKnowledge,verifyRendererFiles} from '../../tools/quality/knowledge.mjs'

test('closed release set: no retired gallery, cards, maintainer ledger or extra folder',()=>{
  const expected=tree()
  assert.equal(expected.length,56)
  for(const name of ['gallery/index.html','registry/core/shared/decisions/a.decision.json',
    'packages/design-knowledge/evidence.json','private/old.json','packs/old/pack.json']){
    assert.throws(()=>assertExactInputs([...expected,[name,Buffer.from('fixture')]],expected),/Unapproved/)
  }
  const modified=expected.slice()
  modified[0]=[modified[0][0],Buffer.from('not the verified data')]
  assert.throws(()=>assertExactInputs(modified,expected),/Unapproved/)
})
test('approved upstream catalog, sources and attribution; reject changed content',()=>{
  const files=Object.fromEntries(designInputs())
  const data=readFileSync(join(root,design,'catalog.json'))
  const notice=files[design+'NOTICE.md']
  const proof=JSON.parse(readFileSync(join(root,design,'evidence.json')))
  const licenses=Object.fromEntries(proof.sources.map(s=>[s.id,files[design+'licenses/'+s.id+'.txt']]))
  const v=(bytes=data,legal=notice,text=licenses)=>verifyKnowledge(bytes,proof,legal,text)
  const catalog=v()
  assert(catalog.entries.every(row=>row.sourceId!=='original'))
  assert.throws(()=>v(Buffer.concat([data,Buffer.from(' ')])),/Catalog/)
  assert.throws(()=>v(data,Buffer.from('old notice')),/notice/)
  assert.throws(()=>v(data,notice,{...licenses,'ui-ux-pro-max':Buffer.from('wrong')}),/license/)
})
test('the consolidated catalog carries only the reviewed source attributions',()=>{
  const inputs=designInputs(),data=new Map(inputs)
  const combined=data.get(design+'extended.json')
  const approved=JSON.parse(combined)
  assert.equal(approved.sources.length,20)
  assert.equal(new Set(approved.entries.map(row=>row.sourceId)).size,20)
  assert(!data.has(design+'extensions/emil-design-skills/manifest.json'))
  assert(!approved.entries.some(row=>row.id==='responsive-table'||row.sourceId==='original'))
  for(const source of approved.sources){
    for(const file of ['LICENSE.txt','NOTICE.md'])assert(data.has(design+'extensions/'+source.id+'/'+file))
  }
  assert(data.has(design+'extensions/pixelfx/UPSTREAM-NOTICE.txt'))
  for(const path of ['catalog.json','evidence.json','extended-evidence.json','extensions/pixelfx/manifest.json']){
    assert(!data.has(design+path))
    const blocked=readFileSync(join(root,design,path))
    if(path!=='extensions/pixelfx/manifest.json'){
      assert.throws(()=>checkEmbeddedDesign(Buffer.concat([combined,blocked]),inputs),/Build-only/)
    }
  }
  checkEmbeddedDesign(combined,inputs)
  assert.throws(()=>checkEmbeddedDesign(Buffer.from('{}'),inputs),/Missing/)
  assert.throws(()=>assertExactInputs(inputs.filter(([key])=>!key.endsWith('UPSTREAM-NOTICE.txt')),inputs),/Unapproved/)
})
test('a stale emitted or embedded gallery fails even when hidden from navigation',()=>{
  const renderer=[['index.html',Buffer.from('<script src="/assets/index-ABCDEFGH.js"></script>')],['assets/index-ABCDEFGH.js',Buffer.from('let x=1')]]
  verifyRendererFiles(renderer)
  assert.throws(()=>verifyRendererFiles([...renderer,['gallery/index.html',Buffer.from('old')]]),/Unexpected/)
  assert.throws(()=>verifyRendererFiles([...renderer,['assets/old-ABCDEFGH.js',Buffer.from('x')]]),/Unreferenced/)
  assert.throws(()=>verifyRendererFiles([renderer[0],[renderer[1][0],Buffer.from('"/gallery/index.html"')]]),/Retired/)
})
