import {createHash} from 'node:crypto'
import {copyFileSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join, resolve} from 'node:path'

export const here = fileURLToPath(new URL('../',import.meta.url))
export const fixture = join(here,'example')
export const lockFile = '.ui-manager/lock.json'
export const read = (root,path) => readFileSync(join(root,path),'utf8')
export const settings = root => JSON.parse(read(root,'.ui-manager.json'))
export const write = (root,path,text) => writeFileSync(join(root,path), text)
export const save = (root,value) => write(root,'.ui-manager.json', JSON.stringify(value,null,2))
export const sum = text => createHash('sha256').update(text).digest('hex')

export function copy(t) {
  const folder = mkdtempSync(join(here,'.test-'))
  t.after(() => {
    if (resolve(folder).startsWith(join(here,'.test-'))) rmSync(folder,{recursive:true,force:true})
  })
  for (const name of ['src','.ui-manager']) cpSync(join(fixture,name),join(folder,name),{recursive:true})
  copyFileSync(join(fixture,'.ui-manager.json'),join(folder,'.ui-manager.json'))
  return folder
}

export function state(project) {
  return Object.fromEntries(readdirSync(join(project,'src/ui-gen')).map(name => {
    const file = join(project,'src/ui-gen',name)
    return [name, [sum(readFileSync(file)),statSync(file,{bigint:true}).mtimeNs]]
  }))
}
