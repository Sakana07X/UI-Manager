import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { cpSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'

export const root = resolve(import.meta.dirname,'../..')
const target = join(root,'target')
const round = process.env.UI_MANAGER_RENDERER_ROUND
export const rendererBuild = round && /^(?:(?:theme-)?r[123]|intake|agent|baseline-ui|library(?:-ux)?|preview(?:-r[123])?)$/.test(round) ? {outDir:join(target,'polish',round,'dist')} : {}
const binary = join(target,'debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
export const read = path => JSON.parse(readFileSync(path,'utf8'))

export function fixture(t, project='apps/desktop') {
  const tmp = mkdtempDisposableSync(join(target,'studio-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(tmp.path)),realpathSync(target))
    assert.ok(basename(tmp.path).startsWith('studio-'))
    tmp.remove()
  })
  const workspace = join(tmp.path,'workspace')
  const home = join(tmp.path,'state')
  mkdirSync(workspace)
  for (const file of ['.ui-manager.json','.ui-manager/lock.json','.ui-manager/generated.json','src','tsconfig.json','index.html']) {
    cpSync(join(root,project,file),join(workspace,file),{recursive:true})
  }
  function run(command, payload = {}, success = true) {
    const result = spawnSync(binary,['studio',command,'--workspace-dir',workspace,'--stdin','--json'],{
      encoding:'utf8', windowsHide:true, timeout:30000, env:{...process.env,UI_MANAGER_HOME:home},
      input:JSON.stringify(payload),maxBuffer:1024*1024,
    })
    if (result.error) throw result.error
    if (!success) {
      assert.notEqual(result.status,0,'Unapproved or invalid change accepted')
      return result.stderr
    }
    assert.equal(result.status,0,result.stderr)
    return JSON.parse(result.stdout)
  }
  const digest = (onlySources=false) => {
    const files = readdirSync(workspace,{recursive:true,withFileTypes:true})
      .filter(info => info.isFile())
      .map(file => join(file.parentPath,file.name).slice(workspace.length+1).replaceAll('\\','/'))
      .filter(file => !onlySources || file.startsWith('src/') && !file.startsWith('src/ui-gen/'))
      .sort()
    return Object.fromEntries(files.map(file =>
      [file,createHash('sha256').update(readFileSync(join(workspace,file))).digest('hex')]))
  }
  return {workspace,home,run,digest}
}

export function changed(state) {
  const draft = structuredClone(state.draft)
  const rows = draft.pages.find(p=>p.id==='connect').regions.main
  const at = id => rows.findIndex(row=>row.blocks.some(b=>b.id===id))
  const a = at('diagnostics'), b = at('clients')
  assert.ok(a>=0 && b>=0 && a!==b)
  ;[rows[a],rows[b]] = [rows[b],rows[a]]
  return {base:state.revision,draft}
}

export function apply(run, payload, undo=false) {
  const review = run('preview', payload)
  assert.ok(review.changes.length)
  const confirm = {base:payload.base,approved:true,review:review.review}
  if (!undo) confirm.draft = payload.draft
  return run(undo?'undo':'apply',confirm)
}

export function corruptView(workspace) {
  const path = join(workspace,'src/views/ConnectView.vue')
  writeFileSync(path,readFileSync(path,'utf8')+'\n<!-- external layout test -->\n')
}

// Test-only native transport. Explicitly bind CLI calls to a disposable workspace;
// never add browser-accessible endpoints or sample projects to the renderer.
export async function attachProject(page, isolated, {selected=true, setup=false, doctorUrl=false}={}) {
  const {workspace,home,run} = isolated
  assert.equal(dirname(dirname(realpathSync(workspace))),realpathSync(target))
  assert.equal(basename(realpathSync(workspace)),'workspace')
  const events=[]
  const brief = read(join(workspace,'.ui-manager.json'))
  const project = {
    id:'project-session',name:brief.projectName,target:brief.target,gate:brief.gateLevel,
    pages:brief.pages.map(({id,title,route})=>({id,title,route})),ready:true,revision:'initial',
  }
  let active=selected
  let pending=false
  function cli(...args) {
    const command=spawnSync(binary,[...args,'--workspace-dir',workspace,'--json'],{
      encoding:'utf8',windowsHide:true,timeout:24000,env:{...process.env,UI_MANAGER_HOME:home},
    })
    assert.equal(command.status,0,command.stderr)
    return JSON.parse(command.stdout)
  }
  await page.exposeBinding('workbenchFixture',({frame},name,args)=>{
    assert.equal(frame,page.mainFrame())
    const summary=()=>pending ? {...project,ready:false,review:'setup-review',
      setup:{files:['.ui-manager.json','.ui-manager/lock.json','.ui-manager/generated.json',
        ...Object.keys(read(join(workspace,'.ui-manager/generated.json'))).map(file=>'src/ui-gen/'+file)],pending:[],inferredRoutes:true}} : project
    if(name==='desktop_status')return {appVersion:'test',project:active?summary():null,updates:'unconfigured',activity:{events:[],usage:null}}
    if(name==='desktop_set_locale'){assert.ok(args&&(args.locale==='zh'||args.locale==='en'));return null}
    events.push([name,args.op])
    if(name==='project_choose'){ active=true; pending=setup; return summary() }
    assert.ok(active)
    assert.equal(args.projectId,project.id)
    if(name==='project_setup'){
      assert.ok(pending)
      assert.equal(args.review,'setup-review')
      pending=false
      return summary()
    }
    assert.ok(!pending)
    if(name==='workspace_doctor')return cli('doctor')
    const {op,payload}=args
    if(name==='studio' && /^studio (read|save|preview|apply|undo)$/.test(op))return run(op.slice(7),payload)
    assert.equal(name,'project_review')
    assert(project.pages.some(item=>item.id===payload.pageId))
    if(op==='context')return cli('context','--page',payload.pageId)
    if(op==='review pull')return cli('review','pull','--page',payload.pageId,...(payload.cursor?['--cursor',payload.cursor]:[]))
    assert.equal(op,'review add')
    return cli('review','add','--page',payload.pageId,...(payload.slot?['--slot',payload.slot]:[]),'--message',payload.message)
  })
  await page.addInitScript(({doctorUrl})=>{
    if (self!==top) return
    window.__TAURI__={core:{async invoke(name,args={}){
      if(doctorUrl && name==='workspace_doctor'){
        const response=await fetch('/__ui-manager/doctor')
        if(!response.ok)throw Error('Unavailable')
        return response.json()
      }
      return window.workbenchFixture(name,args)
    }}}
  },{doctorUrl})
  return {project,events}
}
