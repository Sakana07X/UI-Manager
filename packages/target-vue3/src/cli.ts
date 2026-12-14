import { readFileSync, readSync } from 'node:fs'
import { build, check, lock, snapshot, repair, inspect, validate } from './index.js'
import { inside } from './files.js'
import { bindingPlan } from './binding-plan.js'
import { bindingStatus, scan } from './scan.js'

// The host provides bounded source snapshots only. Do not accept a workspace
// path or propagate JSON diagnostics, which can contain application source.
function planFromStdin() {
  try {
    const input = Buffer.allocUnsafe(8 * 1024 * 1024 + 1)
    let count = 0, n = 0
    do {
      n = readSync(0,input,count,input.length-count,null)
      count += n
      if (count === input.length) throw Error()
    } while (n)
    return bindingPlan(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(input.subarray(0,count))))
  } catch { throw new Error('Invalid binding-plan request') }
}

function repairViews(root: string, file: string | undefined, apply: boolean) {
  const project = validate(root, JSON.parse(readFileSync(inside(root,'.ui-manager.json'),'utf8')))
  const files = file ? [file] : scan(root,project,true).files.filter(f => /^src\/(views|components)\//.test(f))
  const changes = files.map(f => repair(root,f,false)).flatMap(result => result.diff)
  if (apply) changes.forEach(change => repair(root,change.file,true))
  return apply ? {fixed:changes.map(change => change.file)} : {diff:changes}
}

const [command, root, ...args] = process.argv.slice(2)
function run() {
  if (command === 'binding-plan' && root === undefined) return planFromStdin()
  if (command === 'binding-status' && !root) {
    try { return bindingStatus(JSON.parse(readFileSync(0,'utf8'))) }
    catch { throw new Error('Cannot inspect page binding') }
  }
  if (!root) throw new Error('Usage: lock|build|check <project-root> [--fix <relative-component.vue>]')
  if (command === 'snapshot' && !args.length) return snapshot(root)
  if (command === 'lock' && !args.length) return lock(root)
  if (command === 'build' && !args.length) return build(root)
  if (command === 'check' && !args.length) return check(root)
  if (command === 'check' && args.length === 2 && args[1] && ['--fix','--diff'].includes(args[0]!)) {
    return repair(root,args[1],args[0] === '--fix')
  }
  if (command === 'describe' && args.length === 1 && args[0]?.startsWith('src/components/') && args[0].endsWith('.vue')) {
    const {props} = inspect(readFileSync(inside(root,args[0]),'utf8'),args[0])
    return {props}
  }
  if ((command === 'fix' || command === 'diff') && args.length <= 1) {
    return repairViews(root,args[0],command === 'fix')
  }
  throw new Error('Unknown command or option')
}
try {
  process.stdout.write(JSON.stringify(run(),null,2) + '\n')
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
