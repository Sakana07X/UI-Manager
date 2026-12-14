import assert from 'node:assert/strict'
import {withStage} from './output.mjs'
import {prepare,runTests,stage} from './stage.mjs'

const args=process.argv.slice(2)
assert(args.every(arg=>arg==='--prepared'))
await withStage('test',dir=>{
  const prepared=args.includes('--prepared')
  if(!prepared)prepare(dir)
  runTests(stage(dir,false,prepared,true))
})
console.log('Offline desktop checks passed')
