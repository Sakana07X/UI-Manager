import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
import {join,relative} from 'node:path'
import {verifyPublicInputs} from './payload.mjs'
import {audit,root} from './files.mjs'

const args=process.argv.slice(2)
const isolated=args[0]==='--isolated'
function list(base){
  return readdirSync(base,{withFileTypes:true}).flatMap(entry=>{
    if(entry.name==='node_modules'||entry.name==='target')return []
    const path=join(base,entry.name)
    assert(!entry.isSymbolicLink())
    return entry.isDirectory()?list(path):[relative(root,path).replaceAll('\\','/')]
  })
}
if(isolated){
  args.shift()
  audit({files:list(root)})
}else audit()
verifyPublicInputs()
const env={...process.env,UI_MANAGER_PUBLIC_CHECK:'1',CARGO_NET_OFFLINE:'true',
  npm_config_audit:'false',npm_config_fund:'false',npm_config_offline:'true'}
const run=(exe,...cmd)=>execFileSync(exe,cmd,{cwd:root,stdio:'inherit',windowsHide:true,env})
run(process.execPath,'--test','tools/quality/negative.test.mjs')
if(!args.length||args.includes('gate-rust-and-ts-tests')||args.includes('--baseline')){
  run('cargo','check','--workspace','--offline','--locked')
  run('cargo','clippy','--workspace','--all-targets','--offline','--locked','--','-D','warnings')
}
if(args[0]==='--baseline'){
  assert.equal(args.length,1)
  run(process.execPath,'tests/phase4/baseline.mjs')
}else run(process.execPath,'tests/phase3/gates.mjs',...args)
