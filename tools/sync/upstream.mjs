import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {hash, relativeFile, requireThat, safeURL} from './io.mjs'

const MAX=16*1024*1024
export async function retrieve(request, url, cached, attempts=2) {
  safeURL(url)
  const headers={}
  if (cached?.etag && cached.url===url) headers['If-None-Match']=cached.etag
  for (let n=0;n<attempts;n++) {
    let response
    try {
      response=await request(url,{headers,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(12000)})
      if (response.status===304) {
        requireThat(headers['If-None-Match'],'UNEXPECTED_304')
        return {...cached,unchanged:true}
      }
      if (response.status!==200) {
        await response.body?.cancel()
        if ([408,429].includes(response.status) || response.status>=500) continue
        break
      }
      const chunks=[]
      let total=0
      for await (const chunk of response.body) {
        requireThat((total+=chunk.length)<=MAX,'OBJECT_TOO_LARGE')
        chunks.push(chunk)
      }
      const etag=response.headers.get('etag')??null
      requireThat(!etag || (etag.length<=300 && !/[\r\n]/.test(etag)), 'INVALID_ETAG')
      return {url,etag,data:Buffer.concat(chunks)}
    } catch (error) {
      if (['OBJECT_TOO_LARGE','INVALID_ETAG','UNEXPECTED_304'].includes(error.code)) throw error
    }
  }
  requireThat(false,'NETWORK_UNVERIFIED')
}

// Inspect one approved regular file in memory; never extract an archive to disk.
// Unsupported extended headers, links and duplicate targets fail closed.
export function npmFile(archive, integrity, path, sha256) {
  requireThat('sha512-'+createHash('sha512').update(archive).digest('base64')===integrity &&
    (!sha256 || hash(archive)===sha256), 'ARCHIVE_INTEGRITY')
  const tar=gunzipSync(archive,{maxOutputLength:MAX*2})
  let result
  for (let offset=0;offset+512<=tar.length;) {
    const block=tar.subarray(offset,offset+512)
    if (block.every(byte=>!byte)) break
    const field=(i,j)=>block.toString('utf8',i,j).split('\0')[0].trim()
    const octal=(i,j)=>{
      const digits=field(i,j)
      requireThat(/^[0-7]+$/.test(digits),'INVALID_TAR')
      return parseInt(digits,8)
    }
    const sum=block.reduce((a,b,i)=>a+(i>=148 && i<156 ? 32 : b),0)
    requireThat(sum===octal(148,156) && [0,48,53].includes(block[156]),'INVALID_TAR')
    const name=relativeFile([field(345,500),field(0,100)].filter(Boolean).join('/').replace(/\/$/,''))
    const size=octal(124,136)
    offset+=512
    requireThat(offset+size<=tar.length,'INVALID_TAR')
    if (name==='package/'+path) {
      requireThat(!result && block[156]!==53,'DUPLICATE_TAR_ENTRY')
      result=tar.subarray(offset,offset+size)
    }
    offset+=Math.ceil(size/512)*512
  }
  requireThat(result,'MISSING_NPM_FILE')
  return result
}

function packageURL(name,version) {
  requireThat(/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/.test(name) &&
    /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version),'INVALID_PACKAGE_REF')
  return 'https://registry.npmjs.org/'+name+'/-/'+name.split('/').at(-1)+'-'+version+'.tgz'
}

export function locations(source, record) {
  const origin=safeURL(source.url)
  if (source.adapter==='npm-pkg') {
    const parts=record.licenseRef?.match(/^(.+)@([^/]+)\/(.+)$/)
    requireThat(parts && record.tarballUrl===packageURL(source.package,record.version) &&
      record.licenseUrl===packageURL(parts[1],parts[2]), 'UNPINNED_NPM_URL')
    return {url:record.tarballUrl,licenseURL:record.licenseUrl,licenseFile:relativeFile(parts[3])}
  }
  if (source.adapter==='git-repo'||source.adapter==='skill-doc') {
    requireThat(/^[a-f0-9]{40}$/.test(record.upstreamRef),'UNPINNED_GIT')
    const github=origin.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/)
    const gitlab=origin.match(/^https:\/\/gitlab\.com\/([\w.-]+(?:\/[\w.-]+)+)$/)
    requireThat(github || gitlab, 'UNSUPPORTED_GIT')
    const prefix=(github ? 'https://raw.githubusercontent.com/'+github[1] : origin+'/-/raw')+'/'+record.upstreamRef+'/'
    return {url:prefix+record.path,licenseURL:prefix+record.licensePath}
  }
  requireThat(['snippet','token-feed'].includes(source.adapter) &&
    record.upstreamRef==='sha256:'+record.sha256,'UNPINNED_CONTENT')
  requireThat([record.fileUrl,record.licenseUrl].every(u=>new URL(safeURL(u)).origin===new URL(origin).origin),'FOREIGN_ORIGIN')
  requireThat(new URL(record.fileUrl).pathname==='/'+record.path &&
    new URL(record.licenseUrl).pathname==='/'+record.licensePath,'UNAPPROVED_URL_PATH')
  return {url:record.fileUrl,licenseURL:record.licenseUrl}
}
