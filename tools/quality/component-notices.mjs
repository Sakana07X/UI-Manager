import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
const root = resolve(import.meta.dirname, '../..')
const read = file => readFileSync(join(root,file),'utf8')
const lock = JSON.parse(read('package-lock.json')).packages
const path = 'apps/desktop/src/components/upstream/NOTICES.txt'
const records = new Set()
function visit(name) {
  if(records.has(name)) return
  assert.match(name,/^(?:@[\w-]+\/)?[\w-]+$/)
  const entry=lock['node_modules/'+name]
  assert(entry?.integrity?.startsWith('sha512-') && ['Apache-2.0','MIT','0BSD'].includes(entry.license),name)
  const actual = JSON.parse(read('node_modules/'+name+'/package.json'))
  assert.equal(actual.version,entry.version)
  assert.equal(actual.license,entry.license)
  records.add(name)
  for(const dependency of Object.keys(entry.dependencies??{})) visit(dependency)
}
visit('reka-ui')
assert.equal(lock['node_modules/reka-ui'].version,'2.12.0')
assert.equal(lock['node_modules/reka-ui'].integrity,'sha512-MRH1Pn913Ddh/3z9AklI5AykWAkeCCkNcBBDRomCF6jW4liVlXUWwXLFYi8IgXWt7OAPO1wmOBMEvuO2Rgp9cw==')
const output = ['Reka UI desktop preview dependency notices',
  'This includes all direct and transitive dependencies, even where unused code is omitted from the renderer. No Reka agent bridge is enabled.',
  ...Array.from(records).sort().map(name => {
    const folder='node_modules/'+name+'/'
    const entry=lock['node_modules/'+name]
    const files=name==='tslib'?['LICENSE.txt','CopyrightNotice.txt']:name==='reka-ui'?['LICENSE','NOTICE']:['LICENSE']
    return [name+'@'+entry.version+' · '+entry.license, ...files.map(file=>file+'\n'+read(folder+file).replaceAll('\r\n','\n').trim())].join('\n\n')
  })].join('\n\n')+'\n'
if(process.argv[2]==='--write') writeFileSync(join(root,path),output)
else assert.equal(read(path).replaceAll('\r\n','\n'),output,'Desktop preview notices are stale')
console.log('Verified renderer license coverage:',records.size)
