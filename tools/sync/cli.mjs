import {parseArgs} from 'node:util'
import {resolve} from 'node:path'
import {requireThat} from './io.mjs'

async function main() {
  if (process.argv.length===3 && process.argv[2]==='desktop') {
    let input=''
    process.stdin.setEncoding('utf8')
    for await (const part of process.stdin) {
      input+=part
      requireThat(input.length<=7*1024*1024,'INVALID_INPUT')
    }
    const tools=await import('./private.mjs')
    return tools.desktop(JSON.parse(input))
  }
  const {values,positionals:[action,input,...extra]}=parseArgs({allowPositionals:true,options:{
    'workspace-dir':{type:'string'},file:{type:'string'},staging:{type:'string'},scope:{type:'string'},license:{type:'string'},
    author:{type:'string'},name:{type:'string'},cancel:{type:'boolean'},json:{type:'boolean'}
  }})
  const flags={stage:['workspace-dir','scope','license','author','name'],commit:['workspace-dir','cancel'],candidate:['workspace-dir','file'],
    add:['staging'],sync:['staging']}
  requireThat(Object.hasOwn(flags,action) && !extra.length && (input || action==='sync') &&
    Object.keys(values).every(key=>key==='json'||flags[action].includes(key)), 'INVALID_ARGUMENT')
  if (action==='stage'||action==='commit'||action==='candidate') {
    const tools=await import('./private.mjs')
    if (action==='stage') {
      const {privateLicenses}=await import('./convert.mjs')
      requireThat(privateLicenses.has(values.license),'RIGHTS_REQUIRED')
    }
    return tools[action]({...values,workspace:values['workspace-dir']??process.cwd(),home:process.env.UI_MANAGER_HOME,input})
  }
  const tools=await import('./official.mjs')
  const staging=resolve(values.staging??'staging')
  if (action==='add') return tools.add(input,staging)
  const result=await tools.sync({staging,only:input})
  if (!result.complete) process.exitCode=2
  return result
}

try {console.log(JSON.stringify(await main()))}
catch (e) {
  const code=/^[A-Z0-9_]+$/.test(e.code) ? e.code : 'INVALID_SOURCE'
  console.error(JSON.stringify({code}))
  process.exitCode=1
}
