import {randomUUID} from 'node:crypto'
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync} from 'node:fs'
import {basename, extname, isAbsolute, join, dirname} from 'node:path'
import {bytes, clean, decode, hash, immutable, inside, isHash, isSlug, read, readJSON, relativeFile, requireThat, safeURL, write} from './io.mjs'
import {convertPrivate, entryBytes, privateLicenses, validRights, materialHandoff} from './convert.mjs'

function context(workspace, home, native=false, readonly=false) {
  requireThat(isAbsolute(workspace) && !!home && isAbsolute(home), 'ABSOLUTE_ROOTS_REQUIRED')
  if (!readonly) mkdirSync(home,{recursive:true,mode:0o700})
  const root = realpathSync(workspace)
  home = readonly && !existsSync(home) ? home : realpathSync(home)
  const userOnly=root===home
  requireThat(!userOnly || native,'HOME_EQUALS_WORKSPACE')
  return {root,home,userOnly,binding:hash(root)}
}
const namespace = scope => scope==='user' ? 'user-registry' : '.ui-manager/overrides'
const staged = id => 'staging/private/' + id + '.json'
const targets = ({entries,folder}) => entries.map(entry => [folder ? folder+'/'+entry.path : entry.path, entry])

async function inputBytes(ctx, input, options, request) {
  if (/^https:/i.test(input)) {
    const url=safeURL(input)
    // Only an explicit user-side approval can authorize retrieval. A document
    // or checkout cannot grant itself network access. Never probe arbitrary URLs.
    const approval=readJSON(ctx.home,'import-approvals/'+hash(url)+'.json')
    requireThat(/^https:\/\/raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[a-f0-9]{40}\/.+/.test(url) &&
      approval?.url===url && approval.level==='L1' && approval.license==='MIT' &&
      approval.author===options.author && options.license==='MIT' && isHash(approval.sha256),'UNAPPROVED_URL')
    const response = await request(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)})
    requireThat(response.status===200 && response.body,'DOWNLOAD_UNAVAILABLE')
    const chunks=[]
    let total=0
    for await (const chunk of response.body) {
      requireThat((total+=chunk.length)<=2**20,'INPUT_TOO_LARGE')
      chunks.push(chunk)
    }
    const source=Buffer.concat(chunks)
    requireThat(hash(source)===approval.sha256,'INPUT_INTEGRITY')
    return {source,notice:approval.notice,url}
  }
  const source=read(inside(ctx.root,relativeFile(input)))
  const notice=options.license!=='owned' ? decode(read(inside(ctx.root,input+'.license.txt'),65536)) : undefined
  return {source,notice}
}

function current(root, path) {
  const dest=inside(root,path)
  return existsSync(dest) ? read(dest,2**21) : null
}

function inspect(root, prefix, candidate) {
  const rows=targets(candidate).map(([path,entry])=>{
    const old=current(root,prefix+'/'+path)
    const data=entryBytes(entry)
    const status=old===null ? 'new' : old.equals(data) ? 'duplicate' : 'conflict'
    let previousVersion
    try { previousVersion=JSON.parse(decode(old)).version } catch {}
    return {path:prefix+'/'+path,status,sha256:hash(data),version:entry.asset?.version,previousVersion}
  })
  if (!rows.length) return {status:'material-only',rows}
  if (rows.every(r=>r.status==='duplicate')) return {status:'duplicate',rows}
  let duplicateIdentity=false
  try { disjoint(root,prefix,candidate.entries) }
  catch (e) { if (e.code!=='CONFLICT') throw e; duplicateIdentity=true }
  const collision=duplicateIdentity||rows.some(r=>r.status!=='new') ||
    (candidate.folder && existsSync(inside(root,prefix+'/'+candidate.folder)))
  return {status:collision?'conflict':'ready',rows}
}

export async function stage({workspace,home,input,scope='project',license,author,name}, request=fetch) {
  const ctx=context(workspace,home)
  requireThat(['project','user'].includes(scope),'INVALID_SCOPE')
  const ext=extname(input).slice(1).toLowerCase()
  requireThat(['css','hex','svg','json','txt','md','html','vue'].includes(ext),'UNSUPPORTED_SOURCE')
  name ??= basename(input,extname(input)).toLowerCase().replace(/[^a-z0-9-]+/g,'-')
  requireThat(isSlug(name) && clean(author) && privateLicenses.has(license),'RIGHTS_REQUIRED')
  const {source,notice,url}=await inputBytes(ctx,input,{author,license},request)
  const metadata={scope,name,ext,license,author,notice,url}
  return prepare(ctx,source,metadata,false)
}

function prepare(ctx,source,metadata,native) {
  const {scope,license,author,ext,materialSha256}=metadata
  requireThat((scope==='project' || scope==='user') && (!ctx.userOnly || scope==='user'),'INVALID_SCOPE')
  requireThat(isSlug(metadata.name) && ['css','hex','svg','json','txt','md','html','vue'].includes(ext)
    && source.length>0 && source.length<=1048576,'INVALID_INPUT')
  const candidate=convertPrivate(source,metadata)
  const preview=inspect(scope==='user'?ctx.home:ctx.root,namespace(scope),candidate)
  const doc={schemaVersion:1,binding:ctx.binding,metadata,...(candidate.kind==='material'?
    {material:true,originalSha256:hash(source)}:{source:source.toString('base64')})}
  if (native) Object.assign(doc,{nonce:randomUUID(),review:hash(bytes(preview))})
  const stagingId=hash(bytes(doc))
  const material=candidate.material?.slice(0,4000)
  const handoff=materialHandoff(metadata,material)
  immutable(ctx.home,staged(stagingId),bytes(doc))
  const asset=candidate.entries[0]?.asset
  return {stagingId,scope,license,author,kind:candidate.kind,id:candidate.id,...preview,ext,bytes:source.length,
    sourceSha256:hash(source),materialSha256,adjusted:asset?.adjusted,unsupported:asset?.unsupported,
    material,handoff,truncated:material?material.length<candidate.material.length:undefined,canCancel:true,
    copiedFrom:metadata.original?'global':undefined,
    candidate:materialSha256||metadata.original?asset:undefined}
}

function pending(ctx,stagingId,native) {
  requireThat(isHash(stagingId),'INVALID_STAGING_ID')
  const path=inside(ctx.home,staged(stagingId))
  requireThat(existsSync(path),'INVALID_STAGE')
  const blob=read(path,2**21)
  requireThat(hash(blob)===stagingId,'STAGING_INTEGRITY')
  const doc=JSON.parse(decode(blob))
  requireThat(doc.schemaVersion===1 && doc.binding===ctx.binding,'WRONG_WORKSPACE')
  requireThat(Boolean(doc.nonce)===native,'INVALID_STAGE')
  const {scope,name,ext}=doc.metadata
  requireThat((!ctx.userOnly || scope==='user') && ['project','user'].includes(scope) && isSlug(name) && isSlug(ext),'INVALID_STAGE')
  const candidate=doc.material && isHash(doc.originalSha256) ? {kind:'material',entries:[]} :
    convertPrivate(Buffer.from(doc.source,'base64'),doc.metadata)
  return {doc,path,candidate}
}

function returned(ctx,input,source,native) {
  const {doc,path,candidate}=pending(ctx,input,native)
  requireThat(candidate.kind==='material' && source.length<=262144,'INVALID_CANDIDATE')
  const next=prepare(ctx,source,{...doc.metadata,ext:'json',materialSha256:doc.originalSha256??hash(Buffer.from(doc.source,'base64'))},native)
  unlinkSync(path)
  return next
}

export function candidate({workspace,home,input,file}) {
  const ctx=context(workspace,home)
  requireThat(file?.endsWith('.json'),'INVALID_CANDIDATE')
  return returned(ctx,input,read(inside(ctx.root,file),262144),false)
}
// Compare identities across files as well as names. A second filename for an
// existing private ID would otherwise make the registry ambiguous on next load.
function disjoint(root,prefix,entries) {
  const keys=new Set(entries.filter(e=>e.asset).map(e=>e.asset.kind+':'+e.asset.id))
  if (!keys.size) return
  function walk(folder) {
    const dir=inside(root,folder)
    if (!existsSync(dir)) return
    for (const item of readdirSync(dir,{withFileTypes:true})) {
      const path=folder+'/'+item.name
      requireThat(!item.isSymbolicLink(),'LINKED_PATH')
      if (item.isDirectory()) walk(path)
      else if (item.name.endsWith('.json')) {
        const row=readJSON(root,path,2**21)
        requireThat(!keys.has(row.kind+':'+row.id),'CONFLICT')
      }
    }
  }
  walk(prefix)
}

function cleanup(path) {
  try { unlinkSync(path); return true } catch { return false }
}
function publishFile(root,path,data,receipt) {
  try { write(root,path,data) } catch (error) {
    if (error.syscall!=='unlink' || !error.path) throw error
    const dest=lstatSync(inside(root,path),{bigint:true}), temp=lstatSync(error.path,{bigint:true})
    if (!dest.isFile() || dest.ino!==temp.ino || dest.dev!==temp.dev) throw error
    receipt.cleanupWarning=true
    cleanup(error.path)
  }
}
function publish(root,prefix,candidate) {
  const dest=write(root,prefix+'/import-lock.tmp',Buffer.from('import')), receipt={status:'duplicate'}
  try {
    const {status}=inspect(root,prefix,candidate)
    if (status==='duplicate') return receipt
    requireThat(status==='ready','CONFLICT')
    disjoint(root,prefix,candidate.entries)
    if (!candidate.folder) {
      const entry=candidate.entries[0]
      publishFile(root,prefix+'/'+entry.path,entryBytes(entry),receipt)
    } else {
      const final=inside(root,prefix+'/'+candidate.folder,true)
      // Keep the partial pack outside the recursively scanned registry.
      const temp=mkdtempSync(join(dirname(dirname(dest)),'.import-'))
      try {
        for (const entry of candidate.entries) write(temp,entry.path,entryBytes(entry))
        requireThat(!existsSync(final),'CONFLICT')
        renameSync(temp,final)
      } finally {if (existsSync(temp)) rmSync(temp,{recursive:true})}
    }
    receipt.status='committed'
    return receipt
  } finally {if (!cleanup(dest)) receipt.cleanupWarning=true}
}

export function commit({workspace,home,input:stagingId,cancel=false},native=false) {
  const ctx=context(workspace,home,native)
  const {path,doc,candidate}=pending(ctx,stagingId,native)
  if (cancel) {unlinkSync(path);return {status:'cancelled',stagingId}}
  requireThat(candidate.entries.length,'MATERIAL_REQUIRES_CONVERSION')
  if(doc.metadata.original) {
    const {raw}=globalSource(ctx,doc.metadata.original)
    requireThat(raw.equals(Buffer.from(doc.source,'base64')),'CONFLICT')
  }
  const scope=doc.metadata.scope, prefix=namespace(scope), root=scope==='user'?ctx.home:ctx.root
  if(native){
    const fresh=inspect(root,prefix,candidate)
    requireThat(doc.review===hash(bytes(fresh)) && ['ready','duplicate'].includes(fresh.status),'CONFLICT')
  }
  const receipt=publish(root,prefix,candidate)
  if (!cleanup(path)) Object.assign(receipt,{cleanupWarning:true,stageCleanupPending:true})
  return {...receipt,stagingId,scope,id:candidate.id,paths:targets(candidate).map(([path])=>prefix+'/'+path)}
}

function listed(root,dir,relative,target,row) {
  const raw=read(inside(root,relative),2**21), text=decode(raw)
  let kind,id,rights,version,allowCopy=false
  if (row.name.endsWith('.svg')){
    if(target!=='project'||dir!==namespace(target)+'/icons'||!isSlug(row.name.slice(0,-4)))return
    rights=JSON.parse(/^<!-- (.+) -->\r?\n/.exec(text)?.[1]??'null')
    kind='icon';id='custom:'+row.name.slice(0,-4)
  } else {
    const asset=JSON.parse(text)
    if (!asset.private || !isSlug(asset.id) || !isSlug(asset.kind)) return
    ;({id,kind,rights,version}=asset)
    allowCopy=target==='user' && raw.length<=1048576 && copyable(asset,relative)
  }
  if(!isHash(rights?.sourceSha256)||!validRights(rights)||rights.scope!==target)return
  return {scope:target,kind,id,copyable:allowCopy,version:clean(version)?version:undefined,path:relative,sha256:hash(raw),
    author:rights.author,license:rights.license,sourceSha256:rights.sourceSha256}
}

// Enumerate only self-described private records under the two fixed registries.
// Never return raw XML, script, material, an absolute path or an unbounded tree.
function list(ctx,scope) {
  const items=[]
  let remaining=2000,truncated=false
  for (const target of ['project','user']) {
    if (target==='user' && !existsSync(ctx.home)) continue
    if ((scope && scope!==target) || (ctx.userOnly && target!=='user')) continue
    const root=target==='user'?ctx.home:ctx.root
    function visit(row,dir,relative,depth) {
      try {
        if(row.isDirectory()){scan(relative,depth+1);return}
        if(!row.isFile() || !/\.(json|svg)$/.test(row.name))return
        const entry=listed(root,dir,relative,target,row)
        if(entry)items.push(entry)
      }catch{ /* unrelated or unreadable files are never imported by discovery */ }
    }
    const scan=(dir,depth)=>{
      if(depth>6 || remaining<=0 || items.length>=256){truncated=true;return}
      const path=inside(root,dir)
      if(!existsSync(path))return
      for(const row of readdirSync(path,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
        if(--remaining<0 || items.length>=256){truncated=true;break}
        if(row.isSymbolicLink())continue
        const relative=dir+'/'+row.name
        visit(row,dir,relative,depth)
      }
    }
    scan(namespace(target),0)
  }
  return {items,truncated}
}

// A verified, explicit promotion creates a project copy. The compiler never
// consults the user's private library as a silent fallback for a missing file.
const promotable=new Set(['palette','transition','recipe','decision'])
function copyable(asset,path) {
  return asset.private===true && asset.pack==='private' && isSlug(asset.id) && promotable.has(asset.kind)
    && path==='user-registry/'+asset.kind+'s/'+asset.id+'.'+asset.kind+'.json'
    && Array.isArray(asset.dependencies) && asset.dependencies.every(dep=>/^core:[a-z][a-z0-9-]*$/.test(dep))
}
function globalSource(ctx,{id,kind,sha256}) {
  requireThat(!ctx.userOnly && isSlug(id) && promotable.has(kind) && isHash(sha256),'INVALID_SCOPE')
  const path='user-registry/'+kind+'s/'+id+'.'+kind+'.json'
  const raw=read(inside(ctx.home,path),1048576)
  requireThat(hash(raw)===sha256,'CONFLICT')
  const data=JSON.parse(decode(raw))
  const rights=data.rights
  requireThat(copyable(data,path) && rights?.scope==='user' && validRights(rights) && isHash(rights.sourceSha256),'UNVERIFIED_PROVENANCE')
  return {raw,rights}
}
function copy(ctx,{id,kind,sha256}) {
  const original={id,kind,sha256}
  const {raw,rights}=globalSource(ctx,original)
  const {author,license,notice}=rights
  return prepare(ctx,raw,{name:id,scope:'project',ext:'json',license,author,notice,original},true)
}

export function desktop({workspace,home,op,args,source,ext}) {
  const ctx=context(workspace,home,true,op==='list')
  if (op==='list') return list(ctx,args.scope)
  if (op==='copy') return copy(ctx,args)
  if (op==='commit'||op==='cancel')return commit({workspace,home,input:args.stagingId,cancel:op==='cancel'},true)
  requireThat(typeof source==='string','INVALID_INPUT')
  if(op==='candidate'){
    requireThat(ext==='json','INVALID_CANDIDATE')
    return returned(ctx,args.stagingId,Buffer.from(source),true)
  }
  requireThat(op==='stage','INVALID_STAGE')
  const {name,scope,author,license,notice}=args
  return prepare(ctx,Buffer.from(source),{name,scope,author,license,notice,ext},true)
}
