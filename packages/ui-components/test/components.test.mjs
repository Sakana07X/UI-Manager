import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cases } from './cases.ts'
import ts from 'typescript'
import { compileScript, compileTemplate, parse } from '@vue/compiler-sfc'

const root = new URL('../../../', import.meta.url)
const source = file => readFileSync(new URL(file, root), 'utf8')
const index = source('packages/ui-components/src/index.ts')
const catalog = source('packages/ui-components/src/catalog.ts')

test('unique standard IDs in eight groups, excluding icons and motion primitives', () => {
  const ids = new Set(cases.map(c => c.id))
  assert.equal(ids.size, cases.length)
  assert.equal(ids.size, 26)
  assert.equal(new Set(cases.map(c => c.group)).size, 8)
  const keys = [...catalog.matchAll(/'(ui-[a-z-]+)': controls\.(Ui\w+),/g)]
  assert.deepEqual(keys.map(m => m[1]).sort(), [...ids].sort())
  const sources = readdirSync(new URL('packages/ui-components/src/', root)).filter(s => s.endsWith('.vue'))
  assert.deepEqual(sources.sort(), [...keys.map(m => m[2] + '.vue'), 'UiIcon.vue'].sort())
  for (const id of ['ui-icon', 'ui-collapse', 'ui-presence', 'ui-switch', 'ui-stagger-list']) {
    assert.equal(ids.has(id), false)
  }
  assert.ok(index.includes('as UiIcon'))
})

test('the package exposes only public sources; optional adapters are not core dependencies', () => {
  const pkg = JSON.parse(source('packages/ui-components/package.json'))
  assert.deepEqual(pkg.files, ['src'])
  assert.deepEqual(pkg.peerDependencies, { vue: '^3.5.0' })
  for (const entry of Object.values(pkg.exports)) {
    assert.ok(existsSync(new URL(entry, new URL('packages/ui-components/', root))), entry)
  }
  assert.doesNotMatch(catalog + index, /test\/|\.component\.json|registry\//)
  assert.doesNotMatch(catalog, /import\s*\(|\beval\s*\(/)
})

// Inspect Vue's compiled component options without evaluating component code.
// defineModel and defineEmits may be combined by Vue's mergeModels helper.
function contract(script) {
  const file = ts.createSourceFile('control.ts', script, ts.ScriptTarget.Latest)
  const declaration = file.statements.find(ts.isExportAssignment)
  const options = declaration.expression.arguments[0]
  const get = name => options.properties.find(p => p.name?.text === name)?.initializer
  const parts = node => !node ? [] : ts.isCallExpression(node) ? [...node.arguments] : [node]
  const props = new Map()
  for (const obj of parts(get('props'))) {
    for (const prop of obj.properties) props.set(prop.name.text, /required:\s*true/.test(prop.getText(file)))
  }
  const events = parts(get('emits')).flatMap(list => list.elements.map(node => node.text))
  return {props, events}
}

for (const item of cases) test(item.id + ' compiles and satisfies its consumer contract', () => {
  const name = item.id.split('-').map(s => s[0].toUpperCase() + s.slice(1)).join('')
  const entry = 'packages/ui-components/src/' + name + '.vue'
  assert.ok(index.includes("export { default as " + name + " } from './" + name + ".vue'"))
  assert.ok(catalog.includes("'" + item.id + "': controls." + name + ','))
  assert.ok(item.selector)
  assert.ok(item.changes.length >= 2 && item.changes.length <= 4)
  assert.equal(new Set(item.changes.map(x => x.id)).size, item.changes.length)
  const filename = fileURLToPath(new URL(entry, root))
  const raw = source(entry)
  const { descriptor, errors } = parse(raw, { filename })
  assert.deepEqual(errors, [])
  const script = compileScript(descriptor, {
    id: item.id,
    fs: { fileExists: existsSync, readFile: path => readFileSync(path, 'utf8') }
  })
  const template = compileTemplate({
    source: descriptor.template.content, id: item.id, filename,
    compilerOptions: { bindingMetadata: script.bindings }
  })
  assert.deepEqual(template.errors, [])
  const { props, events } = contract(script.content)
  for (const [key, required] of props) {
    if (required) assert.ok(Object.hasOwn(item.props, key), 'Missing required input: ' + key)
  }
  for (const state of [item.props, ...item.changes.map(change => change.props)]) {
    for (const key of Object.keys(state)) {
      assert.ok(props.has(key), 'Unknown input: ' + key)
      assert.ok(Object.hasOwn(script.bindings, key), key)
    }
  }
  assert.deepEqual(events.sort(), [...item.events].sort())
  assert.doesNotMatch(raw, /from ['"](?:reka-ui|motion-v)|demoTriggers|test\/Host/)
})
