import {fileURLToPath} from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parse} from '@vue/compiler-sfc'
import ts from 'typescript'
import {shellLayout} from '../dist/layout.js'

async function selector(project) {
  const sfc = shellLayout(project)
  const script = parse(sfc).descriptor.script.content
  const module = ts.transpileModule(script, {
    compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext},
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(module.outputText).toString('base64')
  return (await import(url)).routeMotion
}
test('generated route selector honors directional overrides, drill-down, siblings and shell switches', async () => {
  const project = JSON.parse(readFileSync(new URL('../example/.ui-manager.json',import.meta.url),'utf8'))
  const from = 'orders-list'
  const to = 'order-detail'
  assert.deepEqual((await selector(project))(from,to),{preset:'none',direction:'forward'})
  project.routeTransitions = {
    defaults:{sibling:'fixture-sibling',drillDown:'fixture-detail',shellSwitch:'fixture-shell'},
    overrides:[{from,to,preset:'fixture-detail'}],
  }
  const live = await selector(project)
  assert.deepEqual(live(from,to),{preset:'fixture-detail',direction:'forward'})
  assert.deepEqual(live(to,from),{preset:'fixture-detail',direction:'backward'})
  assert.deepEqual(live('',from),{preset:'fixture-sibling',direction:'forward'})
  project.routeTransitions.overrides[0].preset = 'fixture-shell'
  const override = await selector(project)
  assert.equal(override(from,to).preset,'fixture-shell')
  assert.equal(override(to,from).preset,'fixture-detail')
  project.routeTransitions.overrides = []
  project.routeTransitions.defaults.drillDown = 'fixture-sibling'
  assert.equal((await selector(project))(from,to).preset,'fixture-sibling')
  project.pages[1].shellMode = 'bare'
  assert.equal((await selector(project))(from,to).preset,'fixture-shell')
})

test('withdrawn transitions require independent project data; never read bundled or cached cards', async () => {
  const {transitions,source}=await import('../dist/assets.js')
  const root=fileURLToPath(new URL('../example/',import.meta.url))
  const project=JSON.parse(readFileSync(new URL('../example/.ui-manager.json',import.meta.url),'utf8'))
  project.routeTransitions.defaults.sibling='slide-x'
  assert.throws(()=>transitions(project,source(root).json),/Unavailable project asset: transitions\/slide-x\.transition\.json/)
  const phase={durationMs:123,xPx:0,yPx:0,fromOpacity:0,toOpacity:1}
  project.motionLevel='subtle'
  project.routeTransitions.defaults.sibling='fixture-motion'
  const render=()=>transitions(project,path=>{
    assert.equal(path,'transitions/fixture-motion.transition.json')
    return {id:'fixture-motion',enter:phase,leave:phase}
  })['transitions.css']
  assert.match(render(),/transition-duration:123ms/)
  assert.match(render(),/prefers-reduced-motion:reduce/)
  project.motionLevel='none'
  assert.doesNotMatch(render(),/transition-duration:123ms/)
})
