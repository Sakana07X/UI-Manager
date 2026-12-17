// The only user-facing output is an already verified, versioned installer.
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {createServer} from 'node:net'
import {existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {allowedVersions,confined,digest,put,root,target,versionPattern} from './inputs.mjs'

const work=join(target,'desktop-native/work')
const publicDir=join(target,'windows')
const checked=path=>confined(root,path)
const parse=path=>JSON.parse(readFileSync(checked(path),'utf8'))
const marker='.ui-manager-build'
const owner=dir=>digest('UI Manager Windows scratch v1\n'+dir.toLowerCase())

// A local Windows named pipe is exclusive and released by the OS on process exit.
// It guards shared Cargo, Vite and packaging outputs, not just publication.
async function lock(){
  assert.equal(process.platform,'win32')
  const pipe=createServer(socket=>socket.destroy())
  const key=digest(root.toLowerCase())
  await new Promise((resolve,reject)=>{
    pipe.once('error',e=>reject(e.code==='EADDRINUSE'?Error('Another Windows build is active'):e))
    pipe.listen('\\\\.\\pipe\\ui-manager-build-'+key,resolve)
  })
  return pipe
}

function inventory(dir){
  const rows=[]
  function visit(current){
    for(const entry of readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
      const path=checked(join(current,entry.name))
      if(entry.isDirectory()){
        visit(path)
        continue
      }
      assert(entry.isFile(),'Unexpected non-file in preview')
      if(path!==join(dir,marker))rows.push([path,digest(readFileSync(path))])
    }
  }
  visit(dir)
  return digest(JSON.stringify(rows))
}
function clear(dir){
  assert.equal(parse(join(dir,marker)).owner,owner(dir),'Unmanaged Windows scratch directory')
  // Never follow a reparse point during cleanup, including nested junctions.
  function check(current){
    for(const entry of readdirSync(current,{withFileTypes:true})){
      assert(!entry.isSymbolicLink(),'Linked scratch entry')
      const path=checked(join(current,entry.name))
      if(entry.isDirectory())check(path)
      else assert(entry.isFile())
    }
  }
  check(checked(dir))
  rmSync(dir,{recursive:true,maxRetries:3})
}

function prepareStage(dir,mode){
  mkdirSync(checked(work),{recursive:true})
  if(existsSync(checked(dir))){
    const old=parse(join(dir,marker))
    assert.equal(old.owner,owner(dir),'Unmanaged Windows scratch directory')
    if(mode==='dev'&&old.ready){
      assert.equal(inventory(dir),old.ready,'Modified preview. Move it aside before rebuilding.')
      clear(dir)
    }else{
      // A hard stop may leave child processes or unreviewed files. Preserve
      // that one interrupted run instead of merging or deleting its contents.
      const backup=checked(join(work,'interrupted'))
      assert(!existsSync(backup),'Move the interrupted build aside before retrying')
      renameSync(dir,backup)
    }
  }
  mkdirSync(checked(dir))
  put(dir,marker,JSON.stringify({owner:owner(dir)}))
}

export async function withStage(mode,action){
  assert(['installer','test','dev'].includes(mode))
  const pipe=await lock()
  const dir=join(work,'windows-stage-'+mode)
  try{
    prepareStage(dir,mode)
    return await runStage(dir,mode,action)
  }finally{
    await new Promise(resolve=>pipe.close(resolve))
  }
}

async function runStage(dir,mode,action){
  let keep=false
  try{
    const result=await action(dir)
    if(mode==='dev'){
      const ready=inventory(dir)
      put(dir,'ready.tmp',JSON.stringify({owner:owner(dir),ready}))
      renameSync(join(dir,'ready.tmp'),checked(join(dir,marker)))
      keep=true
    }
    return result
  }finally{
    if(!keep)clear(dir)
  }
}

// A Low label inherited during packaging prevents NSIS writing to the user's temp folder.
function finishInstaller(path){
  if(process.platform==='win32'){
    try{
      childProcess.execFileSync('icacls',[path,'/setintegritylevel','Medium'],{
        cwd:join(process.env.SystemRoot,'System32'),windowsHide:true,stdio:'ignore',
      })
    }catch(error){
      console.warn('icacls could not set installer integrity to Medium. NSIS may fail to write temporary files.',error.code??error.status)
    }
  }
  return path
}

function measure(path){
  const stat=lstatSync(checked(path))
  assert(stat.isFile()&&stat.nlink===1,'Expected unlinked installer file')
  return {size:stat.size,sha256:digest(readFileSync(path))}
}
function matches(value,actual){
  return value?.size===actual.size&&value.sha256===actual.sha256
}
export function publishVerified(dir){
  assert.equal(dir,join(work,'windows-stage-installer'))
  const report=parse(join(dir,'verification.json'))
  assert.equal(typeof report.version,'string','Invalid installer version')
  assert.match(report.version,versionPattern,'Invalid installer version: '+report.version)
  assert(allowedVersions().includes(report.version),'Unexpected installer version: '+report.version)
  const name='UI-Manager_'+report.version+'_x64-setup.exe'
  assert.equal(report.name,name)
  assert(report.checks?.archive===true&&report.checks.extractedDigests===true&&
    report.checks.exactPayload===true&&report.checks.projectFixtures===false&&
    report.checks.offlineSignature==='ephemeral test key','Incomplete verification')
  const staged=join(dir,name)
  const verified=measure(staged)
  assert(matches(report,verified),'Installer changed after verification')
  const dest=checked(join(publicDir,name))
  const receipt=checked(join(work,name+'.json'))
  const pending=checked(receipt+'.pending')
  mkdirSync(checked(publicDir),{recursive:true})
  if(existsSync(dest)){
    const old=measure(dest)
    if(existsSync(pending)&&matches(parse(pending),old))renameSync(pending,receipt)
    assert(existsSync(receipt)&&matches(parse(receipt),old),'Existing installer is not a known build. Move it aside first.')
    if(matches(verified,old))return finishInstaller(dest)
  }
  // If power is lost between the two renames, the pending receipt proves
  // ownership of the new bytes. A failed first rename leaves the old EXE intact.
  put(dir,'publication.json',JSON.stringify({name,...verified})+'\n')
  renameSync(join(dir,'publication.json'),pending)
  renameSync(staged,dest)
  renameSync(pending,receipt)
  return finishInstaller(dest)
}
