import {test} from 'node:test'
import assert from 'node:assert/strict'
import {inspectDetails} from '../../apps/desktop/src/expert.ts'

const sha256 = 'b'.repeat(64)
const project = { ready:true, pages:[{id:'inbox'}], lock:{present:true, sha256, targetVersion:'0.3.9', assetCount:4} }
const context = {page:'inbox', rev:'sample-rev', rows:[['mail']], layout:'columns', complete:false,
  theme:'light', icons:'lucide', motion:'subtle', task:'internal-handle', other:'not-for-display'}

test('no project or an unmanaged folder does not advertise diagnostics, decisions or CLI actions', () => {
  for (const input of [null, {...project,ready:false}]) {
    const data = inspectDetails(input,'inbox',context,{lock:true})
    assert.equal(data.decisions,null)
    assert.equal(data.digest,null)
    assert.deepEqual(data.commands,[])
    assert(data.checks.every(c => c.passed === undefined))
  }
})
test('technical details identify the current selection and preserve partial or unknown results', () => {
  const data = inspectDetails(project,'inbox',context,{project:true,lock:false})
  assert.equal(data.digest,sha256)
  assert.equal(data.version,'0.3.9')
  assert.equal(data.count,4)
  assert.deepEqual(data.checks.map(c => c.passed),[true,false,undefined,undefined,undefined])
  assert.equal(data.decisions.complete,false)
  assert.deepEqual(data.decisions.rows,[['mail']])
  assert.doesNotMatch(JSON.stringify(data.decisions), /internal-handle|not-for-display/)
  assert.equal(inspectDetails(project,'inbox',{...context,page:'prior'}).decisions,null)
  assert.equal(inspectDetails({...project,lock:{present:false}},'inbox',context).count,null)
  assert.equal(inspectDetails({...project,lock:{...project.lock,sha256:'invalid'}},'inbox').digest,null)
})
test('CLI hints use only a selected page identifier and never include an unchecked path or switch', () => {
  assert.deepEqual(inspectDetails(project,'inbox').commands,[
    'ui-manager context --page inbox --json','ui-manager check --page inbox --json','ui-manager check --all --json'])
  for (const id of ['--all','not a slug','a/b','a; b','abc\n','']) {
    assert.deepEqual(inspectDetails({...project,pages:[{id}]},id).commands,[])
  }
  assert.deepEqual(inspectDetails(project,'not-selected').commands,[])
})
