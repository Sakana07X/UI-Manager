// Discovery contract only: no DSH runtime, client settings, home or real workspace.
// Model of the default project lookups (not a general YAML parser):
// https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/src/discover.ts#L152-L218
// Native tests separately verify the publisher, confirmation and conflict handling.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join, posix as path} from 'node:path'
import test from 'node:test'

const resource = join(import.meta.dirname, '../../apps/desktop/src-tauri/resources/ui-manager')
const doc = readFileSync(join(resource,'SKILL.md'),'utf8')
const companion = readFileSync(join(resource,'references/browser-verification.md'),'utf8')
const header = /^---\nname: ui-manager\ndescription: [^\n]+\n---\n/
const marker = 'UI-Manager application (relative to this DSH workspace): `./repo`'
const parentDoc = doc.replace(header, match=>match+'\n'+marker+'\n')
const workspace = '/fixtures/outer'
const app = workspace+'/repo'
const entry = (root,base='.dsh') => path.join(root,base,'skills','ui-manager','SKILL.md')

// Only model the two project roots, portable filenames and the exact reviewed
// frontmatter. An omitted or custom provider is intentionally not emulated.
function discover(cwd, gitMarkers, files) {
  let root = cwd
  for(let here=cwd;;here=path.dirname(here)) {
    if(gitMarkers.has(path.join(here,'.git'))) { root=here; break }
    if(here===path.dirname(here))break
  }
  return ['.dsh','.agents'].flatMap(base=>candidates(files,path.join(root,base,'skills')+'/'))
}
function candidates(files,prefix){
  const matches=[]
  for(const [file,text] of files){
    if(!file.startsWith(prefix))continue
    const relative=file.slice(prefix.length)
    if(/^[^/]+(?:\.md|\/SKILL\.md)$/.test(relative) && header.test(text))matches.push(file)
  }
  return matches
}

test('bundled workflow has one user-visible name and a relative companion',()=>{
  assert.match(doc,header)
  assert(!doc.includes('\r'))
  assert(doc.includes('(references/browser-verification.md)'))
  assert(doc.includes('binding status --workspace-dir') && doc.includes('--page about --json'))
  assert.match(doc,/check --workspace-dir '[^']+' --all --json/)
  assert(companion.includes('/ui-manager ') && companion.includes('resources/ui-manager/SKILL.md'))
  assert(!doc.includes(marker))
})

test('a child skill is invisible from the parent; direct project entry restores discovery',()=>{
  const git=new Set([app+'/.git'])
  const files=new Map([[entry(app),doc]])
  assert.deepEqual(discover(workspace,git,files),[])
  assert.deepEqual(discover(app+'/app/pages',git,files),[entry(app)])
  files.set(entry(workspace),parentDoc)
  assert.deepEqual(discover(workspace,git,files),[entry(workspace)])
  assert.deepEqual(discover(app,git,files),[entry(app)])
  const locator=parentDoc.match(/UI-Manager application \(relative to this DSH workspace\): `([^\n`]+)`/)
  assert.equal(locator?.[1],'./repo')
  const fromSkill=path.resolve(path.dirname(entry(workspace)),'../../..',locator[1])
  assert.equal(fromSkill,app)
  assert.notEqual(fromSkill,workspace)
  assert(!parentDoc.includes(workspace))
})

test('an ancestor marker changes discovery; a directory name alone is not evidence',()=>{
  const files=new Map([[entry(workspace),parentDoc],[entry(app),doc]])
  assert.deepEqual(discover(workspace,new Set(['/fixtures/.git']),files),[])
  assert.deepEqual(discover(app,new Set([workspace+'/.git']),files),[entry(workspace)])
  assert.deepEqual(discover(app,new Set(),files),[entry(app)])
  assert.deepEqual(discover(app+'/subdir',new Set(),files),[])
})

test('project .dsh outranks .agents; check flat-name collisions, not only directories',()=>{
  const flat=workspace+'/.dsh/skills/ui-manager.md'
  const shared=entry(workspace,'.agents')
  const files=new Map([[shared,doc],[flat,doc],[workspace+'/.dsh/skills/nested/ui-manager/SKILL.md',doc]])
  assert.deepEqual(discover(workspace,new Set(),files),[flat,shared])
  files.delete(flat)
  files.set(entry(workspace),parentDoc)
  assert.deepEqual(discover(workspace,new Set(),files),[entry(workspace),shared])
})

test('nested app sessions use the nearest repository, including a worktree marker',()=>{
  const nested=workspace+'/apps/desktop'
  const files=new Map([[entry(workspace),doc],[entry(nested),doc]])
  const markers=new Set([workspace+'/.git'])
  assert.deepEqual(discover(nested,markers,files),[entry(workspace)])
  markers.add(nested+'/.git')
  assert.deepEqual(discover(nested,markers,files),[entry(nested)])
})
