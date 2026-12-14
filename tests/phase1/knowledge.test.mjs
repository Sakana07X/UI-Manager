import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const base=new URL('../../packages/design-knowledge/',import.meta.url)
const read=file=>readFileSync(new URL(file,base))
const hash=file=>createHash('sha256').update(read(file)).digest('hex')
const evidence=JSON.parse(read('evidence.json'))
const catalog=JSON.parse(read('catalog.json'))
const expected=[
  ['ui-ux-pro-max','https://github.com/nextlevelbuilder/ui-ux-pro-max-skill','v2.15.0','a38d04c3d5c298c851dbe5e6ee1965ee3de42cb5','MIT',4],
  ['modern-web-guidance','https://github.com/GoogleChrome/modern-web-guidance','v1.0.4','583b65a74d801452949eee62242c1e432b804b1e','Apache-2.0',10]
]
function verify(data) {
  assert.equal(data.schemaVersion,1)
  assert.equal(data.sources.length,2)
  assert.equal(evidence.sources.length,2)
  const notice=read('NOTICE.md').toString()
  for (const [id,url,version,ref,license,files] of expected) {
    const lock=evidence.sources.find(v=>v.id===id)
    const src=data.sources.find(v=>v.id===id)
    assert.equal(src.url,url)
    assert(notice.includes(src.name) && notice.includes(ref))
    for (const record of [src,lock]) assert.deepEqual([record.version,record.ref,record.license],[version,ref,license])
    assert.equal(lock.licenseSha256,hash('licenses/'+id+'.txt'))
    assert.equal(lock.files.length,files)
    for (const f of lock.files) {
      assert.match(f.path,/^(?:src\/ui-ux-pro-max\/data\/[a-z-]+\.csv|skills\/modern-web-guidance\/guides\/[a-z-]+\/[a-z-]+\.md)$/)
      assert.match(f.sha256,/^[0-9a-f]{64}$/)
    }
  }
  const ids=new Set()
  const topics=new Set(data.topics.map(v=>v.id))
  for (const v of data.entries) {
    assert(!ids.has(v.id) && topics.has(v.topicId))
    ids.add(v.id)
    const source=data.sources.find(s=>s.id===v.sourceId)
    assert(source,'Unapproved source')
    const link=item=>{
      const [path,n]=item.sourceKey.split('#')
      const file=evidence.sources.find(s=>s.id===source.id).files.find(f=>f.path===path)
      assert(file,'Unapproved file')
      assert(item.url.startsWith(source.url+'/blob/'+source.ref+'/'+path+'#L'),'Not pinned')
      assert.match(item.url,/#L[1-9][0-9]*$/)
      if(n) assert.match(n,/^[1-9][0-9]*$/)
    }
    link(v)
    for (const key of ['sourceCategoryLabel','title','when','recommendation','counterexample']) {
      assert.match(v[key].zh,/\p{Script=Han}/u)
      assert.match(v[key].en,/[a-z]/i)
    }
    if (v.kind==='scenario') {
      assert.equal(v.sourceCategory,v.title.en)
      for (const key of ['pattern','style','color','typography','effects']) assert(v.design[key].zh && v.design[key].en)
      link(v.palette)
      for (const role of ['onPrimary','onSecondary','onAccent']) assert.match(v.palette[role],/^#[A-Fa-f0-9]{6}$/)
      for (const role of ['primary','secondary','accent','background','foreground']) assert.match(v.palette.values[role],/^#[A-Fa-f0-9]{6}$/)
    }
    if(v.kind==='guide') assert(v.sourceKey.includes('/guides/'+v.sourceCategory+'/'))
  }
}
test('reviewed references are fixed to the two licensed upstream revisions',()=>{
  assert.equal(hash('catalog.json'),evidence.catalogSha256)
  assert.equal(hash('NOTICE.md'),evidence.noticeSha256)
  assert.deepEqual(['scenario','style','ux','guide'].map(k=>catalog.entries.filter(v=>v.kind===k).length),[25,11,44,10])
  verify(catalog)
})
test('source IDs, file allowlists and immutable locators fail closed',()=>{
  for(const [key,wrong,re] of [['sourceId','original',/Unapproved source/],['sourceKey','notes.md',/Unapproved file/],['url','https://example.invalid/',/Not pinned/]]) {
    const copy=structuredClone(catalog)
    copy.entries[0][key]=wrong
    assert.throws(()=>verify(copy),re)
  }
})
