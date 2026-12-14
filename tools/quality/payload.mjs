// Shared by the release compiler and post-extraction verification. No input
// from the private ledger is needed to recognize its schema or unredacted rows.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'

const base=resolve(import.meta.dirname,'../..')
const read=path=>readFileSync(join(base,path))
const load=path=>JSON.parse(read(path))
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const names=['Lucide Icons','Tabler Icons','Phosphor Icons','Heroicons']
const ids=['lucide-icons','tabler-icons','phosphor-icons','heroicons']
const prefixes=['lucide','tabler','ph','heroicons']
const fields=['sourceId','upstreamRef','status','version','integrity','indexSha256','licensePath','licenseSha256']

export function assertPackBudget(bytes){
  assert(Number.isSafeInteger(bytes)&&bytes>=0&&bytes<=1500000,'Package budget exceeded')
}

export function proofs(){
  const proof=load('registry/public-icons.lock.json')
  assert.deepEqual(Object.keys(proof),['entries'])
  assert.deepEqual(proof.entries.map(e=>e.sourceId),ids)
  return proof.entries.map((entry,i)=>{
    const prefix=prefixes[i]
    const file='registry/core/shared/icons/'+prefix+'.index.json'
    const {source,provenance}=load(file)
    assert.deepEqual(Object.keys(entry).sort(),[...fields].sort())
    assert.equal(entry.status,'verified')
    assert.equal(source.verification,'verified')
    for(const key of fields.filter(k=>!['indexSha256','status'].includes(k)))assert.equal(entry[key],source[key],prefix+': '+key)
    assert.equal(entry.indexSha256,digest(read(file)))
    assert.equal(entry.licensePath,'registry/core/shared/icons/licenses/'+prefix+'.txt')
    assert.equal(entry.licenseSha256,digest(read(entry.licensePath)))
    const evidence=provenance.find(p=>p.sourceId===entry.sourceId)
    assert(evidence?.author&&evidence.license)
    return {name:names[i],license:evidence.license,version:entry.version}
  })
}

export function verifyCatalog(data){
  assert.deepEqual(Object.keys(data).sort(),['counts','notices','sources'])
  assert.deepEqual(data.sources,proofs(),'Only the four approved public icon records may be named')
  assert.deepEqual(Object.keys(data.counts).sort(),['excluded','pending','registered'])
  for(const n of Object.values(data.counts))assert(Number.isSafeInteger(n)&&n>=0)
  const {excluded,pending,registered}=data.counts
  assert.equal(registered,pending+excluded+ids.length)
  const normalize=text=>text.replaceAll('\r\n','\n').trim()
  const expected=normalize(read('THIRD_PARTY_NOTICES.md').toString()).replace(/\nThese notices cover[^\n]*/,'').replace(/^- Snapshot:[^\n]*\n/gm,'')
  assert(normalize(data.notices)===expected,'Use only published license attribution in the desktop summary')
}

const terms=['sources.yaml','sync-lock.json','plan-v35/','plan-v35\\','skills/ui-manager/SKILL.md',
  '"verificationScope"','"excludePaths"','"targetPack"','"allowPaths"']
const patterns=terms.flatMap(term=>[Buffer.from(term),Buffer.from(term,'utf16le')])
export function verifyBytes(bytes,path){
  assert(Buffer.isBuffer(bytes))
  for(const pattern of patterns)assert(!bytes.includes(pattern),'Maintainer metadata in '+path)
  // Detect simplified copies of the table even after JSON formatting changes.
  for(const key of ['"registered"','"sources"']){
    for(const encoding of ['utf8','utf16le']){
      if(!bytes.includes(Buffer.from(key,encoding)))continue
      const text=bytes.toString(encoding)
      assert(!/"sources"\s*:\s*\[\s*\{(?:[^{}]*\}\s*,\s*\{){4}/.test(text),'Unapproved source table in '+path)
    }
  }
}
export function verifyPublicInputs(){
  verifyCatalog(load('apps/desktop/src/assets/source-index.json'))
  verifyBytes(read('apps/desktop/src/assets/source-index.json'),'public source summary')
}
