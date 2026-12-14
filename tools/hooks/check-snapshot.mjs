// Optional local example. The caller materializes a clean snapshot; this tool
// never reads the index, installs a hook, changes Git settings, or runs a fix.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { lstatSync, mkdtempDisposableSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const target = resolve(import.meta.dirname, '../../target')
const binary = join(target, 'debug', process.platform === 'win32' ? 'ui-manager.exe' : 'ui-manager')
const hash = data => createHash('sha256').update(data).digest('hex')
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const excluded = new Set(['.git', 'node_modules', 'target', 'dist'])

function inventory(root) {
  const files = new Map()
  function walk(dir, prefix) {
    for (const name of readdirSync(dir).sort()) {
      if (!prefix && excluded.has(name)) continue
      const path = join(dir, name)
      const info = lstatSync(path)
      if (info.isSymbolicLink()) throw Error('Linked snapshot input')
      if (info.isDirectory()) walk(path, prefix + name + '/')
      else if (info.isFile()) files.set(prefix + name, hash(readFileSync(path)))
      else throw Error('Unsupported snapshot input')
    }
  }
  walk(root, '')
  return files
}

function verifyGenerated(root, files) {
  const manifest = read(join(root, '.ui-manager/generated.json'))
  const prefix = 'src/ui-gen/'
  const generated = [...files].filter(([path]) => path.startsWith(prefix))
  if (!generated.length || generated.length !== Object.keys(manifest).length ||
    generated.some(([path, digest]) => manifest[path.slice(prefix.length)] !== digest)) {
    throw Error('Generated inventory mismatch')
  }
}

export function checkSnapshot(kind, directory) {
  if (!['staged', 'candidate'].includes(kind) || !directory) {
    throw Error('Usage: check-snapshot.mjs staged|candidate ISOLATED_DIRECTORY')
  }
  const root = realpathSync(directory)
  const before = inventory(root)
  const brief = read(join(root, '.ui-manager.json'))
  if (kind === 'candidate' && brief.gateLevel !== 'L3') throw Error('Required gate: L3')
  verifyGenerated(root, before)
  const temp = mkdtempDisposableSync(join(target, 'hooks-ci-'))
  try {
    const run = spawnSync(binary, ['check', '--all', '--json', '--workspace-dir', root], {
      encoding: 'utf8', windowsHide: true, env: {...process.env, UI_MANAGER_HOME: temp.path},
    })
    if (run.error) throw run.error
    if (run.status !== 0) throw Error('Full check failed: ' + run.stderr.trim().slice(0, 300))
    const checked = JSON.parse(run.stdout)
    if (checked.status !== 'pass' || checked.skipped?.length !== 0 ||
        !checked.snapshot || !checked.receipt?.startsWith('UIM-PASS-')) {
      throw Error('Missing full validation evidence')
    }
    const after = inventory(root)
    if (JSON.stringify([...before]) !== JSON.stringify([...after])) throw Error('Snapshot changed')
    const workspaceId = hash(root)
    const digest = hash(JSON.stringify([...after]))
    // Separate local evidence from workspace receipts. This is an index,
    // not a signature or proof of a particular Git commit or branch policy.
    const evidence = {kind, provenance: 'isolated-copy', gitVerified: false, workspaceId, digest,
      gate: brief.gateLevel ?? 'L1', target: brief.target, snapshot: checked.snapshot}
    const id = hash(JSON.stringify([evidence, checked.receipt]))
    return {...evidence, status: 'pass', localIndex: 'UIM-SNAPSHOT-' + id.slice(0, 16)}
  } finally {
    if (dirname(realpathSync(temp.path)) === realpathSync(target) &&
        basename(temp.path).startsWith('hooks-ci-')) temp.remove()
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(checkSnapshot(...process.argv.slice(2))))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
