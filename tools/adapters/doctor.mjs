import {accessSync, constants, lstatSync, readFileSync, realpathSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {createHash} from 'node:crypto'
// Supported formats are capability metadata, not a scan of installed clients.
const clients=['claude-code','codex','dsh','cursor','copilot','windsurf','cline','roo','antigravity','gemini','opencode']
const format=id=>id==='codex'?'toml':id==='dsh'?'yml':'json'
function executable(name) {
  const fileName = process.platform === 'win32' ? name + '.exe' : name
  // Only fixed distribution siblings and local workspace build outputs.
  for(const profile of ['.','target/debug','target/release']){
    const file=resolve(import.meta.dirname,'../..',profile,fileName)
    if(check(()=>{
      if(!lstatSync(file).isFile())return false
      const actual=realpathSync.native(file)
      if(process.platform==='win32'?actual.toLowerCase()!==file.toLowerCase():actual!==file)return false
      accessSync(file,constants.X_OK)
      return true
    }))return file
  }
  return null
}

function check(fn) {
  try { return Boolean(fn()) } catch { return false }
}
function inspect(workspace) {
  const root = realpathSync(workspace)
  function read(...parts) {
    let path = root
    for (const part of parts) {
      path = join(path,part)
      if (lstatSync(path).isSymbolicLink()) throw new Error('Link')
    }
    const stats = lstatSync(path)
    if (!stats.isFile() || stats.size > 2_000_000) throw new Error('Unsupported')
    return readFileSync(path,'utf8')
  }
  const project = check(() => {
    const data = JSON.parse(read('.ui-manager.json'))
    return data.schemaVersion === 1 && Array.isArray(data.pages) && data.pages.length > 0
  })
  const lock = check(() => {
    const data = JSON.parse(read('.ui-manager','lock.json'))
    return data.schemaVersion === 1 && data.target?.version && Array.isArray(data.assets)
  })
  const layout = check(() => {
    const manifest = JSON.parse(read('.ui-manager','generated.json'))
    const files = Object.keys(manifest)
    return files.length > 0 && files.every(name => {
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) return false
      const content = read('src','ui-gen',name).replaceAll('\r\n','\n')
      return createHash('sha256').update(content).digest('hex') === manifest[name]
    })
  })
  const writable = check(() => {
    accessSync(root,constants.W_OK)
    return lstatSync(root).isDirectory()
  })
  const cli=Boolean(executable('ui-manager'))
  return {project, lock, layout, writable, cli}
}
function instructions(client,action,workspace){
  const result={client,action,mode:'manual',persisted:false,handshake:null}
  if(action==='disconnect')return {...result,removeServer:'ui-manager'}
  const command=executable('ui-manager-mcp')
  if(!command)throw Error('Missing local ui-manager-mcp')
  const args=['--workspace-dir',realpathSync.native(workspace)]
  const entry={command,args}
  let snippet
  if(client==='codex'){
    snippet='[mcp_servers.ui-manager]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify(args)
  }else if(client==='dsh'){
    snippet='mcpServers:\n  ui-manager:\n    command: '+JSON.stringify(command)+'\n    args: '+JSON.stringify(args)
  }else{
    const config=client==='opencode'?{mcp:{'ui-manager':{type:'local',command:[command,...args],enabled:true}}}:
      client==='copilot'?{servers:{'ui-manager':{...entry,type:'stdio'}}}:{mcpServers:{'ui-manager':entry}}
    snippet=JSON.stringify(config,null,2)
  }
  return {...result,format:format(client),snippet}
}
function doctor(workspace) {
  const checks=inspect(workspace)
  const adapters=clients.map(id=>({id,group:['cline','roo'].includes(id)?'cline-roo':id,format:format(id),
    installed:null,configured:null,callable:null,hooks:null,handshake:null}))
  return {kind:'doctor',checks,mode:'read-only',clientDetection:'not-run',adapters,
    integrityLevel:null,updates:null,index:null,pluginVersion:null}
}
try {
  const {values} = parseArgs({options:{
    'workspace-dir':{type:'string'}, json:{type:'boolean'}, action:{type:'string',default:'doctor'},
    client:{type:'string'}, refresh:{type:'boolean'},
  }})
  const action = values.refresh && values.action === 'connect' ? 'refresh' : values.action
  const workspace=values['workspace-dir']??process.cwd()
  if(action!=='doctor'&&(!['connect','refresh','disconnect'].includes(action)||!clients.includes(values.client)))throw Error()
  const result=action==='doctor'?doctor(workspace):instructions(values.client,action,workspace)
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  process.stderr.write('{"code":"INVALID_INPUT","message":"Check workspace, action and client ID."}\n')
  process.exitCode = 1
}
