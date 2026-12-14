import {run} from './inputs.mjs'
import {verifyRenderer} from './renderer.mjs'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {withStage,publishVerified} from './output.mjs'
import {prepare,stage,buildHost} from './stage.mjs'
import {bundle} from './installer.mjs'

const args=process.argv.slice(2)
assert(args.every(arg=>['--prepared','--dev','--fixture-a'].includes(arg)))
const dev=args.includes('--dev')
const prepared=args.includes('--prepared')
await withStage(dev?'dev':'installer',async dir=>{
  if(!prepared)prepare(dir)
  const staged=stage(dir,args.includes('--fixture-a'),prepared)
  await verifyRenderer(staged)
  run(process.execPath,['tests/phase4/packaged-mcp.mjs',staged.app],{stdio:'inherit'})
  buildHost(staged)
  if(dev)console.log('Local preview:',join(staged.app,'ui-manager-desktop.exe'))
  else {
    bundle(staged)
    console.log('Verified installer:',publishVerified(dir))
  }
})
