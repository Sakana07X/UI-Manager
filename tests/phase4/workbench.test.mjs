import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import { fixture, changed, apply, corruptView } from './workbench.fixture.mjs'

function rejectInvalidChanges(run,candidate,request) {
  run('apply',request,false)
  run('apply',{...request,approved:true,review:'unknown'},false)
  run('apply',{...request,approved:true,draft:{...request.draft,density:'compact'}},false)
  run('preview',{...candidate,workspace:'../not-the-workspace'},false)
  const unsafe = structuredClone(candidate)
  unsafe.draft.pages[0].view = 'src/views/Other.vue'
  run('preview',unsafe,false)
  const invalid = structuredClone(candidate)
  invalid.draft.pages[0].regions.main[0].grid = '1+11'
  run('preview',invalid,false)
}

test('switch to neutral system colors and undo without changing the runtime lock', t => {
  const {run,digest} = fixture(t)
  const before = digest()
  const state = run('read')
  const candidate = {base:state.revision,draft:{...state.draft,palette:'runtime-neutral'}}
  const proof = run('preview',candidate)
  assert.equal(proof.lockChanged,false)
  assert.match(proof.tokens,/--ui-brand: Highlight;/)
  assert.doesNotMatch(proof.tokens,/#[0-9a-f]{6}/i)
  const applied = apply(run,candidate)
  assert.equal(run('read').draft.palette,'runtime-neutral')
  apply(run,{base:applied.revision,undo:true},true)
  assert.deepEqual(digest(),before)
})

test('review on a disposable workspace: immutable business bytes, explicit approval, stale input and undo', t => {
  const {run,workspace,home,digest} = fixture(t)
  const before = digest()
  const sources = digest(true)
  const state = run('read')
  assert.deepEqual(state.library.recipes,[])
  assert.ok(state.library.palettes.every(p=>p.id==='runtime-neutral'))
  assert.equal(state.draft.palette,'workbench-slate')
  assert.equal(state.draft.transition,'none')
  assert.equal(state.undoDepth, 0)
  const candidate = changed(state)
  const proof = run('preview',candidate)
  assert.deepEqual(digest(),before)
  assert.ok(proof.changes.some(entry => entry.key === 'connect'))
  assert.ok(proof.outputs.some(file => file.endsWith('connect.layout.vue')))
  assert.ok(proof.tokens.includes('--ui-brand'))
  const request = {...candidate,review:proof.review}
  rejectInvalidChanges(run,candidate,request)
  assert.deepEqual(digest(),before)
  run('save',{...candidate,kind:'draft'})
  assert.deepEqual(run('read').saved,candidate.draft)
  run('save',{...candidate,kind:'recipe',id:'local-layout'})
  run('save',{...candidate,kind:'recipe',id:'local-layout'},false)
  run('save',{...candidate,kind:'recipe',id:'../escape'},false)
  run('save',{base:candidate.base,kind:'transition',id:'local-reveal',enter:180,leave:140,distance:12,scale:.98})
  assert.equal(readdirSync(join(home,'user-registry','recipes')).length,1)
  assert.deepEqual(digest(),before)
  const applied = apply(run,candidate)
  assert.notEqual(applied.revision,state.revision)
  assert.deepEqual(digest(true),sources)
  assert.equal(run('read').undoDepth,1)
  run('apply',{...request,approved:true},false)
  apply(run,{base:applied.revision,undo:true},true)
  assert.deepEqual(digest(),before)
  const previous = run('preview',candidate)
  corruptView(workspace)
  const external = digest()
  run('apply',{...candidate,approved:true,review:previous.review},false)
  assert.deepEqual(digest(),external)
})

test('ten real undo steps, preserving the oldest retained brief and generated assets', t => {
  const {run,digest} = fixture(t)
  const business = digest(true)
  const history = []
  let state = run('read')
  for (let i=0; i<11; i++) {
    const payload = changed(state)
    history.push(digest())
    apply(run,payload)
    state = run('read')
    assert.equal(state.undoDepth,Math.min(i+1,10))
    assert.deepEqual(digest(true),business)
  }
  for (let i=10; i>=1; i--) {
    apply(run,{base:state.revision,undo:true},true)
    state = run('read')
    assert.equal(state.undoDepth,i-1)
    assert.deepEqual(digest(),history[i])
  }
  run('preview',{base:state.revision,undo:true},false)
})
