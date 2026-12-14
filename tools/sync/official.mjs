import {existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {validateSources} from '../../schemas/validate.mjs'
import {candidate} from './candidate.mjs'
import {bytes, clean, decode, hash, immutable, inside, isHash, isSlug, read, readJSON, relativeFile, requireThat, safeURL, spdx, write} from './io.mjs'
import {locations, npmFile, retrieve} from './upstream.mjs'

const base=resolve(import.meta.dirname,'../..')
const local=name=>JSON.parse(readFileSync(join(base,name),'utf8'))
const folder=id=>'pr-candidates/'+id
function prepare(staging) {
  mkdirSync(staging,{recursive:true,mode:0o700})
  const root=realpathSync(staging)
  requireThat(!/(?:^|[\\/])(?:registry|user-registry|\.ui-manager|projects|releases)(?:[\\/]|$)/i.test(root),'NOT_INTERNAL_STAGING')
  return root
}

export function add(input,staging,catalog=local('sources.yaml')) {
  const url=safeURL(input)
  const matches=catalog.sources.filter(s=>{
    const ref=safeURL(s.url)
    return url===ref || url.startsWith(ref+'/')
  }).sort((a,b)=>b.url.length-a.url.length)
  const known=matches[0]
  const id=known?.id ?? 'unreviewed-'+hash(url).slice(0,16)
  requireThat(isSlug(id),'INVALID_SOURCE_ID')
  const github=url.match(/^https:\/\/github.com\/[^/]+\/[^/]+\/blob\/([a-f0-9]{40})\/(.+)$/)
  const restricted=!known || ['L3','L4'].includes(known.level)
  const metadata={schemaVersion:1,sourceId:id,url,level:known?.level??'L4',
    adapter:restricted?'none':known.adapter,adapterHint:new URL(url).hostname==='github.com'?'git-repo':'snippet',
    licenseHint:known?.spdx??null,upstreamRef:github?.[1]??null,fileHint:github?.[2]??null,
    state:restricted?'metadata-only':'review-required',fetch:false,public:false}
  const root=prepare(staging)
  immutable(root,folder(id)+'/proposals/'+hash(url)+'.json',bytes(metadata))
  return metadata
}

function scope(source,record) {
  requireThat(!source.private && source.fetch===true && source.verification==='verified' &&
    source.adapter!=='none' && !['L3','L4'].includes(source.level),'UNAPPROVED_SOURCE')
  requireThat(record.status==='verified' && record.sourceId===source.id && clean(record.author) &&
    record.license===source.spdx && spdx.has(record.license),'LICENSE_OR_ATTRIBUTION')
  requireThat(!source.attribution || record.author===source.attribution,'ATTRIBUTION_MISMATCH')
  requireThat(!record.private && !record.noticeRequired && !source.additionalNotices?.length,'MANUAL_NOTICE_REQUIRED')
  requireThat(/^\d{4}-\d{2}-\d{2}/.test(record.verifiedAt),'MISSING_VERIFICATION_DATE')
  if (record.license==='CC-BY-4.0') requireThat(source.licenseUrl==='https://creativecommons.org/licenses/by/4.0/','LICENSE_LINK_REQUIRED')
  for (const path of [record.path,record.licensePath]) {
    const file=relativeFile(path).toLowerCase()
    requireThat(!/(^|\/)(user-registry|\.ui-manager|private|staging|projects)(\/|$)/.test(file),'PRIVATE_PATH')
    for (const exclusion of source.excludePaths??[]) {
      const prefix=relativeFile(exclusion.replace(/\/\*\*$/,'')).toLowerCase()
      requireThat(file!==prefix && !file.startsWith(prefix+'/'),'RESTRICTED_PATH')
    }
  }
  const subsets=source.level==='L1/L2' ? source.subsets : [source]
  const accepted=subsets.filter(s=>s.allowPaths?.includes(record.path))
  requireThat(accepted.length===1 && ['L1','L2'].includes(accepted[0].level),'UNAPPROVED_FILE')
  requireThat(record.license!=='CC-BY-4.0' || accepted[0].level==='L2','RULE_ONLY')
  return accepted[0].level
}

function inventory() {
  const shared=join(base,'registry/core/shared')
  return readdirSync(shared,{recursive:true}).filter(f=>f.endsWith('.json')).sort().map(f=>{
    const {id,kind,tags=[]}=JSON.parse(readFileSync(join(shared,f)))
    return {id,kind,tags}
  })
}

async function verify(source,record,level,prev,request,existing) {
  const {url,licenseURL,licenseFile}=locations(source,record)
  const cache=prev?.fingerprint===hash(bytes(record)) ? prev : null
  // A content cache hit never bypasses the independent license probe.
  const license=await retrieve(request,licenseURL,cache?.license)
  let notice=cache?.notice
  if (!license.unchanged) {
    const raw=licenseFile?npmFile(license.data,record.licenseIntegrity,licenseFile):license.data
    requireThat(raw.length && hash(raw)===record.licenseSha256,'LICENSE_DRIFT')
    notice=decode(raw)
    requireThat(notice.trim(),'EMPTY_NOTICE')
  }
  const content=await retrieve(request,url,cache?.content)
  let converted=cache?.converted
  if (!content.unchanged) {
    const raw=licenseFile ? npmFile(content.data,record.integrity,record.path,record.tarballSha256) : content.data
    requireThat(raw.length && hash(raw)===record.sha256,'CONTENT_DRIFT')
    converted=candidate(source,record,level,raw,existing)
  }
  const receipt=({url,etag})=>({url,etag})
  return {fingerprint:hash(bytes(record)),record,level,notice,license:receipt(license),
    content:receipt(content),converted}
}

function previous(root,dir) {
  const head=readJSON(root,dir+'/last-good.json')
  if (!head) return null
  requireThat(isHash(head.digest),'INVALID_POINTER')
  const raw=read(inside(root,dir+'/objects/'+head.digest+'.json'),32*1024*1024)
  requireThat(hash(raw)===head.digest,'CACHE_INTEGRITY')
  return JSON.parse(decode(raw))
}

async function single(root,source,entries,request,existing,now) {
  const dir=folder(source.id)
  const guard=dir+'/sync.tmp'
  write(root,guard,Buffer.from('sync'))
  try {
    validateSources({schemaVersion:1,sources:[source]},{schemaVersion:1,entries})
    const levels=entries.map(r=>scope(source,r))
    // Complete preflight before the first I/O to an upstream.
    for (const entry of entries) locations(source,entry)
    const old=previous(root,dir)
    const policy=hash(bytes(source))
    const verified=[]
    for (const [i,record] of entries.entries()) {
      const prior=old?.entries.find(e=>e.record.path===record.path)
      if (prior && (prior.record.license!==record.license || prior.record.licenseSha256!==record.licenseSha256)) {
        requireThat(record.reviewedLicenseChangeFrom===prior.record.licenseSha256,'LICENSE_DRIFT')
      }
      verified.push(await verify(source,record,levels[i],old?.policy===policy?prior:null,request,existing))
    }
    const snapshot=bytes({schemaVersion:1,sourceId:source.id,policy,public:false,entries:verified})
    const digest=hash(snapshot)
    immutable(root,dir+'/objects/'+digest+'.json',snapshot)
    const state={sourceId:source.id,status:'verified-candidate',digest,reviewRequired:true,checkedAt:now}
    write(root,dir+'/last-good.json',bytes(state),true)
    return state
  } catch (error) {
    const network=error.code==='NETWORK_UNVERIFIED'
    const result={sourceId:source.id,status:network?'unverified':'frozen',
      code:error.code||'CONVERSION_FAILED',checkedAt:now,reviewRequired:true,
      redistributionPaused:!network && existsSync(inside(root,dir+'/last-good.json'))}
    // Keep the last verified data intact; a freeze is an independent,
    // explicit hold, not automatic approval of the previous release.
    write(root,dir+(network?'/unverified.json':'/quarantine.json'),bytes(result),true)
    return result
  } finally {unlinkSync(inside(root,guard))}
}

export async function sync({catalog=local('sources.yaml'),lock=local('sync-lock.json'),staging,
  request=fetch,only,now=new Date().toISOString(),existing=inventory()}) {
  requireThat(catalog.schemaVersion===1 && lock.schemaVersion===1,'INVALID_POLICY')
  const ids=new Set(),numbers=new Set()
  for (const row of catalog.sources) {
    requireThat(isSlug(row.id) && !ids.has(row.id) && !numbers.has(row.number),'DUPLICATE_SOURCE')
    ids.add(row.id)
    numbers.add(row.number)
  }
  requireThat(!only || ids.has(only),'UNKNOWN_SOURCE')
  requireThat(lock.entries.every(e=>ids.has(e.sourceId)), 'UNKNOWN_LOCK_SOURCE')
  const results=[]
  for (const source of [...catalog.sources].sort((a,b)=>a.number-b.number)) {
    if (only && source.id!==only) continue
    if (!source.fetch) {
      results.push({sourceId:source.id,status:'disabled'})
      continue
    }
    const entries=lock.entries.filter(e=>e.sourceId===source.id).sort((a,b)=>a.path.localeCompare(b.path,'en'))
    try {results.push(await single(prepare(staging),source,entries,request,existing,now))}
    catch (error) {results.push({sourceId:source.id,status:'unverified',code:error.code||'IO_FAILED'})}
  }
  return {complete:results.every(r=>['disabled','verified-candidate'].includes(r.status)),results}
}
