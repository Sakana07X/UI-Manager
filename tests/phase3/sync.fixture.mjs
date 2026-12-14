import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import assert from 'node:assert/strict'

const binary = resolve(import.meta.dirname,'../../target/debug/ui-manager'+(process.platform==='win32'?'.exe':''))
export function cli(dir,home,...args) {
  return JSON.parse(execFileSync(binary,[...args,'--workspace-dir',resolve(dir),'--json'],{
    env:{...process.env,UI_MANAGER_HOME:resolve(home)},encoding:'utf8',stdio:'pipe',windowsHide:true
  }))
}

export function preparePrivatePalette(dir,home,name='locally-minted-teal') {
  writeFileSync(join(dir,'theme.css'),':root { --brand: #087F78; --bg-canvas: #FCFFFE; }\n',{flag:'wx'})
  const staged=cli(dir,home,'source','stage','theme.css','--scope','project','--license','owned','--author','Local designer','--name',name)
  assert.equal(staged.status,'ready')
  const result=cli(dir,home,'source','commit',staged.stagingId)
  assert.equal(result.status,'committed')
  assert.equal(result.paths[0],'.ui-manager/overrides/palettes/'+name+'.palette.json')
  return result
}
