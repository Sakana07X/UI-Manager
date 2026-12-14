// Windows test-only package rehearsal: no host executable, bundler or setup.
import assert from 'node:assert/strict'
import {basename,join} from 'node:path'
import {mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {run} from '../windows/inputs.mjs'
import {stage} from '../windows/stage.mjs'
import {withStage} from '../windows/output.mjs'
import {verifyBytes} from './payload.mjs'

await withStage('test',dir=>{
  const flags=['--phase4','--desktop-stage='+basename(dir)]
  run(process.execPath,['tools/packager/build.mjs',...flags],{stdio:'inherit'})
  const {app,manifest,env}=stage(dir)
  const files=Object.keys(manifest)
  for(const file of files)verifyBytes(readFileSync(join(app,file)),file)
  const modules=files.filter(f=>f.startsWith('node_modules/'))
  assert(!modules.some(f=>/^node_modules\/(?:@rolldown|rolldown|@vitejs\/plugin-vue|vite\/(?:dist|bin))\//.test(f)))
  for(const f of ['typescript/lib/typescript.js','vue-tsc/bin/vue-tsc.js','lightningcss/node/index.js','vite/client.d.ts','vite/LICENSE.md']){
    assert(manifest['node_modules/'+f],f)
  }
  const size=list=>list.reduce((n,f)=>n+statSync(join(app,f)).size,0)
  assert(size(modules)<60000000,'Native development toolchain regression')
  console.log(JSON.stringify({files:files.length,nodeBytes:size(['bin/node.exe']),moduleBytes:size(modules),
    stagedBytesExcludingHostAndNsis:size(files)}))
  const project=join(app,'probe')
  mkdirSync(project)
  const envNoPath=Object.fromEntries(Object.entries(env).filter(([k])=>!/^path$|^node_/i.test(k)))
  envNoPath.PATH=join(env.SystemRoot??env.SYSTEMROOT,'System32')
  envNoPath.UI_MANAGER_HOME=join(dir,'test-home')
  function cli(op,...args){
    const p=spawnSync(join(app,'ui-manager.exe'),[op,...args,'--workspace-dir',project,'--json'],
      {env:envNoPath,cwd:dir,windowsHide:true,encoding:'utf8',timeout:60000})
    assert.ifError(p.error)
    return p
  }
  function good(op,...args){
    const p=cli(op,...args)
    assert.equal(p.status,0,p.stderr+' '+p.stdout)
    return JSON.parse(p.stdout)
  }
  assert(good('new','--target','vue3').created)
  assert.equal(good('build').build,'ok')
  assert.equal(good('check','--all').status,'pass')
  const probe=join(project,'src/type-proof.ts')
  writeFileSync(probe,'export const label: string = 19\n',{flag:'wx'})
  const failed=cli('check','--all')
  assert.notEqual(failed.status,0)
  assert.match(failed.stdout+failed.stderr,/TS2322|TYPECHECK|vue-tsc/i)
  writeFileSync(probe,'export const label: string = "ok"\n')
  assert.equal(good('check','--all').status,'pass')
  run(process.execPath,['tests/phase4/packaged-mcp.mjs',app],{stdio:'inherit'})
  console.log('Verified: packaged Vue compile, type failure and repair without Node on PATH; MCP parity.')
})
