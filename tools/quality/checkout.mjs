// Local prospective checkout only. No archive, remote, VCS write or installation.
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,copyFileSync,rmSync,realpathSync,lstatSync} from 'node:fs'
import {dirname,join} from 'node:path'
import assert from 'node:assert/strict'
import {root,audit,manifest} from './files.mjs'

audit({internal:true})
const args=process.argv.slice(2)
if(args.length===1&&args[0]==='--inventory')process.exit(0)
assert(process.env.npm_execpath,'Use npm run check:checkout')
function ensure(base,name){
  const path=join(base,name)
  if(!lstatSync(path,{throwIfNoEntry:false}))mkdirSync(path)
  assert(!lstatSync(path).isSymbolicLink()&&realpathSync(path)===path)
  return path
}
const station=ensure(ensure(root,'target'),'quality')
const temp=mkdtempSync(join(station,'clean-'))
try{
  for(const file of manifest){
    mkdirSync(dirname(join(temp,file)),{recursive:true})
    copyFileSync(join(root,file),join(temp,file))
  }
  const env={...process.env,CARGO_NET_OFFLINE:'true',npm_config_offline:'true',
    UI_MANAGER_HOME:join(temp,'target','test-home'),UI_MANAGER_PUBLIC_CHECK:'1'}
  for(const key of ['NODE_PATH','NODE_OPTIONS','CARGO_TARGET_DIR','UI_MANAGER_CANDIDATE','UIM_LOCAL_TEST_PUBLIC'])delete env[key]
  for(const key of Object.keys(env))if(/^npm_config_/i.test(key))delete env[key]
  env.npm_config_offline='true'
  function npm(...cmd){
    execFileSync(process.execPath,[process.env.npm_execpath,...cmd],{cwd:temp,env,stdio:'inherit',windowsHide:true})
  }
  npm('ci','--ignore-scripts','--offline','--no-audit','--no-fund')
  npm('run','check:public','--','--isolated',...args)
}finally{
  assert(realpathSync(temp)===temp&&dirname(temp)===station&&!lstatSync(temp).isSymbolicLink())
  rmSync(temp,{recursive:true,maxRetries:5})
}
