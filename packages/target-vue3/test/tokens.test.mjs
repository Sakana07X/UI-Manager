import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {cpSync, mkdtempDisposableSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {parseTargetVersion, source, tokens} from '../dist/assets.js'
import {build, check, lock} from '../dist/index.js'

const here = import.meta.dirname
const example = join(here,'../example')
const desktop = join(here,'../../../apps/desktop')
const read = (dir,file) => readFileSync(join(dir,file),'utf8')
const engine = read(here,'../../../registry/core/shared/runtime/engine.json')
const brief = dir => JSON.parse(read(dir,'.ui-manager.json'))
const css = dir => read(dir,'src/ui-gen/tokens.css').split('\n').slice(1).join('\n').trimEnd()

test('target snapshots use the compiler package version', () => {
  const {version} = JSON.parse(read(here,'../package.json'))
  assert.equal(source('.').snapshot().target.version,version)
})

test('target version rejects malformed package versions', () => {
  const missing = JSON.parse(read(here,'../package.json'))
  delete missing.version
  for (const bad of ['', '   ', '0.1', 'v0.1.1', '0.1.1/../../x', '01.0.0', '0.0.0', missing.version]) {
    assert.throws(() => parseTargetVersion(bad), /Invalid Vue target version/)
  }
  assert.equal(parseTargetVersion('0.1.1'), '0.1.1')
})

test('both built-ins match generated tokens, including the forced color fallback', () => {
  const runtime = JSON.parse(engine)
  const system = tokens(brief(example),()=>runtime)
  assert.equal(system,css(example))
  assert.doesNotMatch(system,/#[0-9a-f]{6}|forced-colors/i)
  const output = tokens(brief(desktop),()=>runtime)
  assert.equal(output,css(desktop))
  const [themes,forced] = output.split('@media (prefers-reduced-motion: reduce)')[0].split('@media (forced-colors: active) {')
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

function customTokens(extras, motionLevel='none') {
  const runtime=JSON.parse(engine)
  const palette={modes:runtime.colors.presets['workbench-slate'].modes, extras}
  const project={...brief(desktop),palette:{preset:'local'},motionLevel}
  return tokens(project, file=>file==='runtime/engine.json' ? runtime : palette)
}

test('spring levels and reduced motion match the Rust byte fixtures', () => {
  const reset='@media (prefers-reduced-motion: reduce) {\n:root {\n' +
    '  --ui-spring-sm: 0ms;\n  --ui-spring-md: 0ms;\n  --ui-spring-lg: 0ms;\n}\n}'
  const [active,reduced]=css(desktop).split('\n@media (prefers-reduced-motion: reduce)')
  assert.equal('@media (prefers-reduced-motion: reduce)'+reduced,reset)
  assert.equal(customTokens(undefined,'subtle'),css(desktop))
  const idle=active.replace(/(--ui-spring-\w+: )\d+ms/g,(_,prefix)=>prefix+'0ms')
  assert.equal(customTokens(),idle)
  for (const [level,times] of [['subtle',[140,180,240]],['expressive',[180,240,320]]]) {
    let i=0
    const expected=idle.replace(/(--ui-spring-\w+: )0ms/g,(_,prefix)=>prefix+times[i++]+'ms')
    assert.equal(customTokens(undefined,level),expected+'\n'+reset)
  }
})

test('zero-duration scales stay disabled even with expressive motion', () => {
  const runtime=JSON.parse(engine)
  runtime.version='0.3.0'
  for (const spring of Object.values(runtime.motion.scales)) spring.durationMs=0
  const render=motionLevel=>tokens({...brief(example),motionLevel},()=>runtime)
  for (const level of ['none','subtle','expressive']) assert.equal(render(level),css(example))
  runtime.motion.scales.md.durationMs=180
  const [active,reset]=render('expressive').split('@media (prefers-reduced-motion: reduce)')
  assert.equal(active.trimEnd(),css(example).replace('--ui-spring-md: 0ms','--ui-spring-md: 240ms'))
  assert.match(reset,/--ui-spring-md: 0ms;/)
})

test('motion level must be present and valid', () => {
  const runtime=JSON.parse(engine)
  const project=brief(example)
  delete project.motionLevel
  const render=()=>tokens(project,()=>runtime)
  assert.throws(render,/Unknown motion level/)
  for (const level of [null,1,'unknown']) {
    project.motionLevel=level
    assert.throws(render,/Unknown motion level/)
  }
})

test('paired extras are ordered in both themes and use system colors when forced', () => {
  const text=customTokens({light:{'chart-1':'#abcdef',accent:'#FE1234'},
    dark:{accent:'#012345','chart-1':'#FEDCBA'}})
  const pairs=[...text.matchAll(/  --ui-accent: (\S+);\n  --ui-chart-1: (\S+);/g)]
  assert.deepEqual(pairs.map(m=>m.slice(1)),[['#FE1234','#abcdef'],['#012345','#FEDCBA'],['CanvasText','CanvasText']])
  const light=Object.fromEntries(Array.from({length:16},(_,i)=>['chart-'+i,'#123456']))
  assert.doesNotThrow(()=>customTokens({light,dark:light}))
  light.more='#123456'
  assert.throws(()=>customTokens({light,dark:light}),/Too many/)
})

test('extras reject invalid names, unsafe values, and incomplete themes', () => {
  const ok={accent:'#123456'}
  for (const key of ['brand','bg-canvas','spring-xl','font','mono','body','leading','heading','caption','gap',
    'Accent','a;','0bad','a_b','a'.repeat(33)]) {
    const mode={[key]:'#234567'}
    assert.throws(()=>customTokens({light:mode,dark:mode}),/Invalid extra/)
  }
  for (const value of ['#123456;}','#abc','var(--x)',null,12,['#abcdef']])
    assert.throws(()=>customTokens({light:ok,dark:{accent:value}}),/Invalid extra/)
  for (const extras of [null,[],{light:ok},{dark:null},{day:ok},{light:ok,dark:{other:'#123456'}}])
    assert.throws(()=>customTokens(extras),/extra/)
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
  const old = JSON.stringify({...neutral,target:{...neutral.target,version:'0.1.0'}})
  writeFileSync(join(root,'.ui-manager/lock.json'),old)
  assert.throws(()=>build(root),/lock mismatch/)
  assert.throws(()=>lock(root),/Existing project lock differs/)
  assert.equal(read(root,'.ui-manager/lock.json'),old)
  writeFileSync(join(root,'.ui-manager/lock.json'),JSON.stringify({...neutral,assets:[]}))
  assert.throws(()=>build(root),/lock mismatch/)
  assert.throws(()=>check(root),/lock mismatch/)
})

test('inline local palettes are validated and pinned before builds', t => {
  const tmp = mkdtempDisposableSync(join(here,'../.test-'))
  t.after(()=>tmp.remove())
  const root = tmp.path
  cpSync(join(example,'src'),join(root,'src'),{recursive:true})
  cpSync(join(example,'.ui-manager/generated.json'),join(root,'.ui-manager/generated.json'))
  const project = brief(example)
  const asset = {id:'local-demo',kind:'palette',pack:'local',version:'0.4.0',schemaVersion:1,
    modes:JSON.parse(engine).colors.presets['workbench-slate'].modes,
    extras:{light:{accent:'#123456'},dark:{accent:'#abcdef'}}}
  project.palette.preset = asset.id
  const save = (...assetOverrides) =>
    writeFileSync(join(root,'.ui-manager.json'),JSON.stringify({...project,assetOverrides}))
  save(asset)
  const pinned = lock(root)
  assert.deepEqual(pinned.assets.find(a=>a.path.startsWith('inline/')),{
    path:'inline/palettes/local-demo.palette.json',version:asset.version,
    sha256:createHash('sha256').update(JSON.stringify(asset)).digest('hex'),
  })
  build(root)
  const original = css(root)
  assert.match(original,/--ui-accent: #123456;/)
  save(asset,asset)
  assert.throws(()=>build(root),/Invalid inline/)
  for (const change of [{pack:'core'},{private:true},{version:''},{schemaVersion:2},{kind:'transition'}]) {
    save({...asset,...change})
    assert.throws(()=>build(root),/Invalid inline|Unsupported asset|Unavailable project asset/)
  }
  save({...asset,extras:{light:asset.extras.light}})
  assert.throws(()=>build(root),/Mismatched extra/)
  save({...asset,version:'0.4.1'})
  assert.throws(()=>build(root),/lock mismatch/)
  asset.modes.dark['text-primary'] = asset.modes.dark['bg-canvas']
  save(asset)
  assert.throws(()=>build(root),/Insufficient contrast/)
  assert.equal(css(root),original)
})
