// Public checkout baseline. No desktop packaging, browsers, or token measurements.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync, readdirSync} from 'node:fs'
import {join, resolve} from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const args = process.argv.slice(2)
const opts = { cwd: root, stdio: 'inherit', windowsHide: true,
  env: {...process.env, UI_MANAGER_REQUIRE_COMPILED: '1'} }
const node = (...args) => execFileSync(process.execPath, args, opts)
if (args[0] === '--benchmark') {
  const benchmark = join(root, 'benchmarks/phase1/run.mjs')
  assert(existsSync(benchmark), 'Optional benchmarks not present. Run npm run phase1:check without --benchmark.')
  node(benchmark, ...args.slice(1))
} else {
  assert.equal(args.length, 0, 'Use --benchmark before optional benchmark arguments.')
  const tests = folder => {
    const files = readdirSync(join(root, folder)).filter(f => f.endsWith('.test.mjs') && f !== 'preview.test.mjs').sort()
    assert(files.length > 0, 'No tests in ' + folder)
    return files.map(f => join(folder, f))
  }
  node('node_modules/typescript/bin/tsc', '-p', 'packages/target-vue3')
  node('--test', ...tests('tests/phase1'), ...tests('packages/target-vue3/test'))
  node('node_modules/vue-tsc/bin/vue-tsc.js', '--noEmit', '-p', 'packages/target-vue3/example')
  execFileSync('cargo', ['test', '--locked', '--offline', '-p', 'ui-manager-core', '--lib'], opts)
  console.log('PASS: public baseline (assets, contracts, recipes, Vue compiler and types, Rust core).')
}
