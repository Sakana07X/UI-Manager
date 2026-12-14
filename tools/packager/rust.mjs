import assert from 'node:assert/strict'
import {readdirSync,readFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {root,run,sha as digest,confined} from './release.mjs'

export function rustNotices(env={},nativeManifest){
  const packages=new Map()
  // The desktop has its own Cargo.lock. Include both exact dependency graphs,
  // even if the same crate resolves to different versions in each.
  for(const file of [join(root,'Cargo.toml'),nativeManifest].filter(Boolean)){
    const data=JSON.parse(run('cargo',['metadata','--format-version','1','--filter-platform','x86_64-pc-windows-msvc',
      '--offline','--locked','--manifest-path',file],root,env))
    for(const pkg of data.packages)if(pkg.source?.startsWith('registry+'))packages.set(pkg.id,pkg)
  }
  const notices=[]
  const licenses=join(root,'tools/windows/licenses')
  const extra=JSON.parse(readFileSync(join(licenses,'sources.json'),'utf8'))
  for(const pkg of packages.values()) {
    const path=dirname(pkg.manifest_path)
    const names=readdirSync(path,{withFileTypes:true}).filter(entry=>entry.isFile() && /^(licen[cs]e|notice|copyright|copying)([._-]|$)/i.test(entry.name))
    notices.push(pkg.name+' '+pkg.version+' — '+(pkg.license ?? 'see package')+'\nhttps://crates.io/crates/'+pkg.name+'/'+pkg.version)
    if(!names.length) {
      const source=extra[pkg.name+'-'+pkg.version]
      assert(source,'Missing Rust license: '+pkg.name)
      const data=readFileSync(confined(licenses,join(licenses,source.file)))
      assert.equal(digest(data),source.sha256)
      notices.push(source.url+'\n'+data.toString('utf8'))
    }
    for(const entry of names) {
      const text=readFileSync(join(path,entry.name),'utf8')
      assert(!text.includes('\0'))
      notices.push(entry.name+'\n'+text)
    }
  }
  return notices.join('\n\n')
}
