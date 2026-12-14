import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {cpSync, mkdtempDisposableSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {tokens} from '../dist/assets.js'
import {build, check, lock} from '../dist/index.js'

const here = import.meta.dirname
const example = join(here,'../example')
const desktop = join(here,'../../../apps/desktop')
const read = (dir,file) => readFileSync(join(dir,file),'utf8')
const engine = read(here,'../../../registry/core/shared/runtime/engine.json')
const brief = dir => JSON.parse(read(dir,'.ui-manager.json'))
const css = dir => read(dir,'src/ui-gen/tokens.css').split('\n').slice(1).join('\n').trimEnd()

test('both built-ins match generated tokens, including the forced color fallback', () => {
  const runtime = JSON.parse(engine)
  const system = tokens(brief(example),()=>runtime)
  assert.equal(system,css(example))
  assert.doesNotMatch(system,/#[0-9a-f]{6}|forced-colors/i)
  const output = tokens(brief(desktop),()=>runtime)
  assert.equal(output,css(desktop))
  const [themes,forced] = output.split('@media (forced-colors: active) {')
  const [light,dark] = themes.split(':root[data-theme="dark"] {')
  const {modes} = runtime.colors.presets['workbench-slate']
  for (const [name,body] of Object.entries({light,dark})) {
    const entries = [...body.matchAll(/--ui-([\w-]+): (#[A-F0-9]{6});/g)]
    assert.equal(entries.length,22)
    assert.deepEqual(Object.fromEntries(entries.map(([,key,value])=>[key,value])),modes[name])
  }
  assert.equal(forced.trim(),':root, :root[data-theme="dark"] {' + system.split(':root {')[1].split('  --ui-spring-')[0] + '}\n}')
})

test('invalid slots, CSS expressions and low contrast fail before rendering', () => {
  for (const mode of ['light','dark']) {
    const runtime = JSON.parse(engine)
    const entries = runtime.colors.presets['workbench-slate'].modes[mode]
    const render = () => tokens(brief(desktop),()=>runtime)
    for (const [key,bg] of [['text-muted','bg-canvas'],['danger','danger-subtle'],
      ['text-inverse','brand-hover'],['border-default','brand-subtle']]) {
      const saved = entries[key]
      entries[key] = entries[bg]
      assert.throws(render,/Insufficient contrast/)
      entries[key] = saved
    }
    entries['brand-subtle'] = 'color-mix(in oklab, red, blue)'
    assert.throws(render,/Invalid palette value/)
    delete entries['brand-subtle']
    assert.throws(render,/22 color slots/)
  }
})

test('custom palettes zero springs on request and keep the forced color fallback', () => {
  const base = JSON.parse(engine)
  const springs = {sm:120, md:240, lg:360}
  const scales = Object.fromEntries(Object.entries(springs)
    .map(([size,durationMs]) => [size, {...base.motion.scales[size], durationMs}]))
  const runtime = {...base, motion:{...base.motion, scales}}
  const palette = {schemaVersion:1, id:'brand-custom', modes:base.colors.presets['workbench-slate'].modes}
  const project = {...brief(example), palette:{preset:'brand-custom', modes:['light','dark']}}
  const render = level => tokens({...project, motionLevel:level},
    file => file === 'runtime/engine.json' ? runtime : palette)
  const none = render('none')
  const subtle = render('subtle')
  assert.match(none, /@media \(forced-colors: active\) \{/)
  for (const [size,durationMs] of Object.entries(springs)) {
    assert.match(none, new RegExp(`--ui-spring-${size}: 0ms;`))
    assert.match(subtle, new RegExp(`--ui-spring-${size}: ${durationMs}ms;`))
  }
})

test('one pinned runtime supports both presets and rejects stale builds', t => {
  const tmp = mkdtempDisposableSync(join(here,'../.test-'))
  t.after(()=>tmp.remove())
  const root = tmp.path
  cpSync(join(example,'src'),join(root,'src'),{recursive:true})
  cpSync(join(example,'.ui-manager/generated.json'),join(root,'.ui-manager/generated.json'))
  const project = brief(example)
  const save = () => writeFileSync(join(root,'.ui-manager.json'),JSON.stringify(project))
  save()
  const neutral = lock(root)
  assert.deepEqual(neutral.assets.find(a=>a.path==='runtime/engine.json'),{
    path:'runtime/engine.json', version:JSON.parse(engine).version,
    sha256:createHash('sha256').update(engine).digest('hex'),
  })
  assert.deepEqual(build(root).changed,[])
  project.palette.preset = 'workbench-slate'
  save()
  assert.deepEqual(lock(root),neutral)
  assert.deepEqual(build(root).changed,['src/ui-gen/tokens.css'])
  assert.deepEqual(build(root).changed,[])
  assert.deepEqual(check(root).pending,[])
  writeFileSync(join(root,'.ui-manager/lock.json'),JSON.stringify({...neutral,assets:[]}))
  assert.throws(()=>build(root),/lock mismatch/)
  assert.throws(()=>check(root),/lock mismatch/)
})
