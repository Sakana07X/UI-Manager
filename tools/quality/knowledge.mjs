// Build-only source admission. Do not ship evidence inventories or local paths.
import assert from 'node:assert/strict'
import {verifiedExtensions} from '../knowledge/extensions.mjs'
import {createHash} from 'node:crypto'
import {readFileSync,lstatSync,realpathSync} from 'node:fs'
import {join,resolve} from 'node:path'

const root=realpathSync(resolve(import.meta.dirname,'../..'))
const hash=value=>createHash('sha256').update(value).digest('hex')
export const engine='registry/core/shared/runtime/engine.json'
export const design='packages/design-knowledge/'
const reviewed={evidence:'71abeed25465a2534ab259d6b1956293d5ffc194a6061f611049579441877002',engine:'1c3a9e24b33e79d7040a8fc98c57bd05c4338625e491098af694f86feca48526'}
const upstream={
  'ui-ux-pro-max':['2.15.0','a38d04c3d5c298c851dbe5e6ee1965ee3de42cb5','MIT'],
  'modern-web-guidance':['1.0.4','583b65a74d801452949eee62242c1e432b804b1e','Apache-2.0'],
}
function file(name) {
  const p=join(root,name)
  assert.equal(realpathSync(p),p)
  assert(lstatSync(p).isFile())
  return readFileSync(p)
}
export function verifyKnowledge(data,evidence,notice,licenses) {
  assert.equal(data.length<=2*1024*1024,true,'Knowledge payload exceeds limit')
  assert.equal(hash(data),evidence.catalogSha256,'Catalog differs from reviewed source evidence')
  assert.equal(hash(notice),evidence.noticeSha256,'Knowledge notice differs from evidence')
  const catalog=JSON.parse(data)
  for(const doc of [catalog,evidence]){
    assert.equal(doc.schemaVersion,1)
    assert.deepEqual(doc.sources.map(s=>s.id).sort(),Object.keys(upstream).sort())
    for(const item of doc.sources){
      const [version,ref,license]=upstream[item.id]
      assert.equal(item.version.replace(/^v/,''),version)
      assert.equal(item.ref,ref)
      assert.equal(item.license,license)
    }
  }
  for(const source of evidence.sources){
    assert.equal(hash(licenses[source.id]),source.licenseSha256,'Knowledge license mismatch')
    assert(source.files.length&&source.files.every(f=>f.path&&/^[a-f0-9]{64}$/.test(f.sha256)))
  }
  const ids=new Set(), topics=new Set(catalog.topics.map(t=>t.id)), used=new Set()
  assert.equal(topics.size,catalog.topics.length)
  for(const row of catalog.entries){
    assert(row.id&&!ids.has(row.id)&&topics.has(row.topicId),'Invalid knowledge identity')
    assert(Object.hasOwn(upstream,row.sourceId)&&row.sourceKey&&row.sourceCategory,'Missing upstream evidence')
    assert(row.title.zh&&row.title.en&&row.url?.startsWith('https://'),'Missing public attribution')
    ids.add(row.id)
    used.add(row.sourceId)
  }
  assert.equal(used.size,2)
  return catalog
}

export function designInputs(){
  const proof=file(design+'evidence.json')
  assert.equal(hash(proof),reviewed.evidence,'Unreviewed knowledge evidence')
  const data=file(design+'catalog.json'),notice=file(design+'NOTICE.md')
  const licenses=Object.fromEntries(Object.keys(upstream).map(id=>[id,file(design+'licenses/'+id+'.txt')]))
  verifyKnowledge(data,JSON.parse(proof),notice,licenses)
  const extension=verifiedExtensions()
  const names=new Set()
  for(const [name,bytes] of extension){
    assert(!names.has(name)&&Buffer.isBuffer(bytes)&&bytes.length>0,'Invalid extension payload: '+name)
    names.add(name)
    assert(name===design+'extended.json'||/^packages\/design-knowledge\/extensions\/[a-z0-9-]+\/(?:NOTICE\.md|(?:UPSTREAM-NOTICE|LICENSE)\.txt)$/.test(name),
      'Only the consolidated catalog and attribution files may ship')
  }
  const combined=JSON.parse(extension.find(([name])=>name===design+'extended.json')[1])
  const sourceIds=new Set(combined.sources.map(source=>source.id))
  assert.equal(sourceIds.size,combined.sources.length)
  for(const id of sourceIds){
    for(const name of ['NOTICE.md','LICENSE.txt'])assert(names.has(design+'extensions/'+id+'/'+name),'Missing attribution for '+id)
  }
  assert(combined.entries.every(item=>sourceIds.has(item.sourceId)&&item.sourceKey&&item.url),'Unattributed entry')
  return [...extension,[design+'NOTICE.md',notice],
    ...Object.entries(licenses).map(([id,bytes])=>[design+'licenses/'+id+'.txt',bytes])]
}

export function checkEmbeddedDesign(bytes,inputs=designInputs()){
  const entry=inputs.find(([path])=>path===design+'extended.json')
  assert(entry&&bytes.includes(entry[1]),'Missing or stale embedded design catalog')
  for(const name of ['catalog.json','evidence.json','extended-evidence.json']){
    assert(!bytes.includes(file(design+name)),'Build-only reference embedded: '+name)
  }
  for(const marker of ['knowledge-evidence-v2','"manifestSha256":' ]){
    assert(!bytes.includes(Buffer.from(marker)),'Internal source receipt embedded')
  }
}
export function checkEngine(bytes){
  assert.equal(hash(bytes),reviewed.engine,'Unexpected runtime contract')
}
export function assertExactInputs(entries,expected){
  const actual=entries.map(([name,bytes])=>name+' '+hash(bytes)).sort()
  assert.deepEqual(actual,expected.map(([name,bytes])=>name+' '+hash(bytes)).sort(),'Unapproved packaged assets or stale payload')
}
export function verifyRendererFiles(items){
  const entries=new Map(items)
  assert.equal(entries.size,items.length)
  const html=entries.get('index.html')?.toString('utf8')
  assert(html,'Missing renderer entry')
  const visited=new Set()
  function visit(path){
    if(visited.has(path))return
    const data=entries.get(path)
    assert(data,'Missing renderer asset '+path)
    visited.add(path)
    if(!/\.(?:js|css|html)$/.test(path))return
    const text=data.toString('utf8')
    assert(!/gallery\/index\.html|component-lab|离线组件画廊|data-example=|\.decision\.json|__ui-manager\/orders|orders-demo|readonly-demo|private\.invalid/.test(text),'Retired gallery, decision or fixture in '+path)
    for(const target of entries.keys()){
      if(target!=='index.html'&&text.includes(target.split('/').pop()))visit(target)
    }
  }
  for(const key of entries.keys()){
    assert(key==='index.html'||/^assets\/[\w.-]+-[\w-]{8}\.(?:js|css|png|svg)$/.test(key),'Unexpected renderer member: '+key)
  }
  visit('index.html')
  assert.equal(visited.size,entries.size,'Unreferenced renderer output')
}
