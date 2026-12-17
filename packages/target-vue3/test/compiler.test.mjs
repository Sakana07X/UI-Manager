import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import ts from 'typescript'
import {build, check, inspect, lock, repair, rowSpans, validate} from '../dist/index.js'
import {validateProject} from '../../../schemas/validate.mjs'
import {icons} from '../dist/icons.js'
import {copy, fixture, lockFile, read, save, settings, state, sum, write} from './compiler.support.mjs'

const layout = 'src/ui-gen/orders-list.layout.vue'

test('dual-page project matches shared contract, generated SHA-256, no drift', () => {
  assert.equal(validateProject(settings(fixture)).target, 'vue3')
  const result = check(fixture)
  assert.deepEqual(result.pending,[])
  assert.deepEqual(result.findings,[])
  assert.deepEqual(result.props['src/components/UiIcon.vue'],['name'])
  const manifest = JSON.parse(read(fixture,'.ui-manager/generated.json'))
  assert.equal(Object.keys(manifest).length,9)
  for (const [name, hash] of Object.entries(manifest)) {
    const output = read(fixture,'src/ui-gen/' + name)
    const [header, ...body] = output.split('\n')
    assert.ok(header.includes('sha256:' + sum(body.join('\n'))), name)
    assert.equal(hash,sum(output))
    assert.ok(!output.includes('\r'))
  }
})
test('reorder rewrites one layout only; business and lock untouched; no-op preserves mtimes', t => {
  const root = copy(t)
  const project = settings(root)
  const files = [...project.pages.map(p => p.view),lockFile,'src/main.ts','src/App.vue']
  const baseline = files.map(f => sum(read(root,f)))
  const before = state(root)
  assert.deepEqual(build(root).changed,[])
  assert.deepEqual(state(root),before)
  const rows = project.pages[0].regions.main
  ;[rows[0],rows[1]] = [rows[1],rows[0]]
  save(root,project)
  assert.deepEqual(build(root).changed,[layout])
  const html = read(root,layout)
  assert.ok(html.indexOf('name="toolbar"') > html.indexOf('name="orders-count"'))
  assert.deepEqual(files.map(f => sum(read(root,f))), baseline)
  assert.deepEqual(check(root).pending,[])
  const reordered = state(root)
  assert.deepEqual(build(root).changed,[])
  assert.deepEqual(state(root),reordered)
})
test('rejects missing slots, unknown page targets, duplicate names, mismatched spans, cycles and paths', t => {
  const root = copy(t)
  const current = state(root)
  for (const mutate of [
    p => p.pages[0].regions.main[0].blocks[0].id = 'new-toolbar',
    p => p.pages[0].regions.main[0].blocks[0].interactions[0].target = 'overlay:not-found',
    p => p.pages[1].id = 'orders-list',
    p => p.pages[1].regions.main[0].blocks[0].span = 12,
    p => p.pages[0].parentPageId = 'order-detail',
    p => p.pages[0].view = '../orders.vue',
  ]) {
    const project = settings(root)
    mutate(project)
    save(root,project)
    assert.throws(() => build(root))
    assert.deepEqual(state(root),current)
  }
  assert.throws(() => validate(root,{...settings(root),schemaVersion:2}))
})
test('manually changed files get unique backups; unmanaged collisions never overwrite', t => {
  const root = copy(t)
  const original = read(root,layout)
  write(root,layout,'edited by hand')
  assert.throws(() => build(root),/Modified/)
  assert.throws(() => build(root),/Modified/)
  const backups = readdirSync(join(root,'src/ui-gen')).filter(name => name.endsWith('.bak'))
  assert.equal(backups.length,2)
  for (const name of backups) assert.equal(read(root,'src/ui-gen/' + name),'edited by hand')
  assert.equal(read(root,layout),'edited by hand')
  build(root,{restore:['orders-list.layout.vue']})
  assert.equal(read(root,layout),original)
  write(root,'.ui-manager/generated.json','{}')
  assert.throws(() => build(root),/Unmanaged/)
  assert.equal(read(root,layout),original)
})
test('retired lock references block compiler writes without touching existing data', t => {
  const root = copy(t)
  const old = JSON.parse(read(root,lockFile))
  const path = 'transitions/slide-x.transition.json'
  old.assets.push({path, version:'0.1.0', sha256:'0'.repeat(64)})
  const privatePath = '.ui-manager/overrides/' + path
  mkdirSync(join(root,'.ui-manager/overrides/transitions'),{recursive:true})
  write(root,privatePath,'{"id":"slide-x"}')
  write(root,lockFile,JSON.stringify(old))
  const file = 'src/components/Sample.vue'
  write(root,file,'<template><div class="flex"><div class="truncate">A</div></div></template>')
  const records = [file,privatePath,lockFile,'.ui-manager.json','.ui-manager/generated.json']
  const before = state(root)
  const bytes = records.map(f=>read(root,f))
  for (const operation of [build,lock,check,()=>repair(root,file,true)]) {
    assert.throws(()=>operation(root),/Unavailable project asset: transitions\/slide-x\.transition\.json/)
  }
  assert.deepEqual(state(root),before)
  assert.deepEqual(records.map(f=>read(root,f)),bytes)
  old.assets.at(-1).path='overrides/'+path
  write(root,lockFile,JSON.stringify(old))
  assert.throws(()=>build(root),/lock mismatch/)
})
test('current lock is mandatory; mutation and concurrent builds fail closed', t => {
  const root = copy(t)
  const original = read(root,lockFile)
  write(root,lockFile,'{}')
  assert.throws(() => build(root),/lock mismatch/)
  assert.throws(() => lock(root),/differs/)
  write(root,lockFile,original)
  write(root,'.ui-manager/build.lock',String(process.pid))
  assert.throws(() => build(root),/Concurrent/)
  assert.equal(read(root,'.ui-manager/build.lock'),String(process.pid))
})
test('missing views may be pending during setup, never acceptable on delivery', t => {
  const root = copy(t)
  const p = settings(root)
  p.pages[0].view = 'src/views/Unbound.vue'
  save(root,p)
  assert.deepEqual(build(root).pending,['src/views/Unbound.vue'])
  assert.throws(() => check(root),/Missing view/)
})
test('mobile, tablet and desktop boundaries keep input order', () => {
  const row = {grid:'4+4+4'}
  for (const w of [375,639]) assert.deepEqual(rowSpans(row,w), [12,12,12])
  for (const w of [640,768,1023]) assert.deepEqual(rowSpans(row,w), [6,6,12])
  for (const w of [1024,1280]) assert.deepEqual(rowSpans(row,w), [4,4,4])
  assert.deepEqual(rowSpans({grid:'9+3'},375), [12,12])
  assert.deepEqual(rowSpans({grid:'9+3'},768), [12,12])
  assert.deepEqual(rowSpans({grid:'9+3'},1024), [9,3])
  assert.deepEqual(rowSpans({grid:'8+4'},768),[12,12])
})
test('Vue warnings are located and unambiguous fixes alone are idempotent', t => {
  const root = copy(t)
  const file = 'src/components/Sample.vue'
  const sample = '<template>\n<div class="flex"><div class="truncate">A</div>' +
    '<a @mouseenter="alert(1)" class="transition-all">B</a>' +
    '<div v-for="(entry,index) in entries" :key="index">{{entry}}</div></div></template>'
  write(root,file,sample)
  const preview = repair(root,file)
  assert.equal(preview.diff.length,1)
  assert.deepEqual(new Set(preview.findings.map(f=>f.rule)),new Set(['VUE001','VUE002','VUE003']))
  assert.ok(preview.findings.every(f=>f.line === 2 && f.column > 0))
  assert.equal(read(root,file),sample)
  repair(root,file,true)
  assert.equal(read(root,file),sample.replace('class="truncate"','class="truncate min-w-0"'))
  assert.deepEqual(repair(root,file,true).diff,[])
  assert.throws(() => inspect('<template><section></template>','invalid.vue'))
  assert.throws(() => repair(root,layout,true),/Not a business/)
})
test('private sprites preserve the supplied attribution for each license', () => {
  const clauses={
  'MIT':'Permission is hereby granted, free of charge. Provided "as is" without warranty.',
  'Apache-2.0':'Apache License,\n Version 2.0\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n2. Grant of Copyright License.',
  'BSD-2-Clause':'Redistribution and use in source and binary forms\n1. Redistributions of source code must retain this disclaimer.\n2. Redistributions in binary form must reproduce this disclaimer.',
  'BSD-3-Clause':'Redistribution and use in source and binary forms\n1. Redistributions of source code must retain this disclaimer.\n2. Redistributions in binary form must reproduce this disclaimer.\n3. Neither the name of the copyright holder nor the names of its contributors',
  'ISC':'Permission to use, copy, modify, and/or distribute this software.\nTHE AUTHOR DISCLAIMS ALL WARRANTIES.',
  'CC-BY-4.0':'Creative Commons Attribution 4.0 International Public License\nBy exercising the Licensed Rights.\nSection 3 – License Conditions.',
  }
  const render=rights=>{
    const read=()=>'<!-- '+JSON.stringify(rights)+' -->\n<svg><path/></svg>'
    return icons({icons:{}},new Set(['custom:mark']),{read})['icons-sprite.svg']
  }
  assert.doesNotMatch(render({license:'owned',author:'Ada'}),/metadata/)
  for (const [license,body] of Object.entries(clauses)) {
    const notice='Copyright Ada & <Team>\n'+body
    const sprite=render({license,author:'Ada',notice})
    assert.ok(sprite.includes('<metadata>Copyright Ada &amp; &lt;Team&gt;\n'+body+'</metadata>'))
    assert.doesNotMatch(sprite,/MIT/)
    assert.throws(()=>render({license,author:'Ada'}),/notice/)
    assert.throws(()=>render({license,author:'Other',notice}),/notice/)
  }
  assert.throws(()=>render({license:'unknown',author:'Ada',notice:'Ada'}),/notice/)
})

test('custom symbol, duplicate names, malformed SVG and unknown icon diagnostics', t => {
  const root = copy(t)
  const path = '.ui-manager/overrides/icons'
  mkdirSync(join(root,path),{recursive:true})
  const icon = path + '/search.svg'
  const component = 'src/components/Secondary.vue'
  write(root,component,'<template><UiIcon name="custom:search"/><UiIcon name="lucide:search"/></template>')
  write(root,icon,'<svg viewBox="0 0 24 24"><path fill="currentColor" d="M1 1h12v12H1Z"/></svg>')
  rmSync(join(root,lockFile))
  lock(root)
  build(root)
  const sprite = read(root,'src/ui-gen/icons-sprite.svg')
  assert.equal(sprite.match(/id="lucide:search"/g).length,1)
  assert.equal(sprite.match(/id="custom:search"/g).length,1)
  assert.ok(sprite.includes('fill="currentColor"'))
  write(root,icon,'<svg><script>alert(1)</script></svg>')
  assert.throws(() => build(root),/SVG/)
  assert.equal(read(root,'src/ui-gen/icons-sprite.svg'),sprite)
  write(root,component,'<template><UiIcon name="lucide:missing-symbol"/></template>')
  assert.throws(() => build(root),/Missing offline icon/)
  assert.ok(existsSync(join(root,layout)))
})

const parseTs = file => ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
const unwrapExpression = node => {
  while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression
  return node
}
const variableDeclarations = (node,name,found = []) => {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) found.push(node)
  ts.forEachChild(node,child => { variableDeclarations(child,name,found) })
  return found
}
const declaredGrids = file => {
  const found = variableDeclarations(parseTs(file),'grids')
  assert.equal(found.length,1,`expected one grids declaration in ${file}`)
  assert.ok(found[0].initializer,`grids declaration in ${file} has no initializer`)
  const literal = unwrapExpression(found[0].initializer)
  assert.ok(ts.isArrayLiteralExpression(literal),`grids in ${file} must be an array literal`)
  return literal.elements.map(element => {
    assert.ok(ts.isStringLiteral(element),`grids in ${file} must contain only string literals`)
    return element.text
  })
}
const gridLiterals = file => {
  const found = []
  const visit = node => {
    if (ts.isStringLiteral(node) && /^\d+(?:\+\d+)*$/.test(node.text)) found.push(node.text)
    ts.forEachChild(node,visit)
  }
  ts.forEachChild(parseTs(file),visit)
  return found
}

const skipLineComment = (source,start) => {
  const end = source.indexOf('\n',start)
  return end < 0 ? source.length : end
}
const skipBlockComment = (source,start) => {
  let depth = 1
  for (let i = start + 2; i < source.length; i++) {
    if (source.startsWith('/*',i)) { depth++; i++ }
    else if (source.startsWith('*/',i)) { depth--; i++ }
    else continue
    if (depth === 0) return i + 1
  }
  return source.length
}
const skipString = (source,start) => {
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === '\\') { i++; continue }
    if (source[i] === '"') return i + 1
  }
  return source.length
}
const skipIdent = (source,start) => {
  let i = start
  while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i++
  return i
}
const rustTokens = source => {
  const tokens = []
  for (let i = 0; i < source.length;) {
    const c = source[i]
    if (/\s/.test(c)) { i++; continue }
    if (source.startsWith('//',i)) { i = skipLineComment(source,i); continue }
    if (source.startsWith('/*',i)) { i = skipBlockComment(source,i); continue }
    if (c === '"') {
      const end = skipString(source,i)
      tokens.push(['string',source.slice(i + 1,end - 1)])
      i = end
      continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const end = skipIdent(source,i)
      tokens.push(['ident',source.slice(i,end)])
      i = end
      continue
    }
    tokens.push(['punct',c])
    i++
  }
  return tokens
}
const isPunct = (token,text) => token?.[0] === 'punct' && token[1] === text
const rustGrids = source => {
  const tokens = rustTokens(source)
  const declarations = tokens.map(([kind,text],index) =>
    kind === 'ident' && text === 'const' && tokens[index + 1]?.[0] === 'ident' &&
    tokens[index + 1]?.[1] === 'SUPPORTED_GRIDS' ? index : -1).filter(index => index >= 0)
  assert.equal(declarations.length,1,'expected one SUPPORTED_GRIDS declaration')
  const start = declarations[0]
  const equal = tokens.findIndex((token,index) => index > start && isPunct(token,'='))
  assert.ok(equal > start,'no SUPPORTED_GRIDS initializer')
  const open = tokens.findIndex((token,index) => index > equal && isPunct(token,'['))
  assert.ok(open > equal,'no SUPPORTED_GRIDS array')
  const values = []
  let i = open + 1
  for (; i < tokens.length && !isPunct(tokens[i],']'); i++) {
    if (isPunct(tokens[i],',')) continue
    assert.equal(tokens[i][0],'string','SUPPORTED_GRIDS must contain only string literals')
    values.push(tokens[i][1])
  }
  assert.ok(i < tokens.length,'unterminated SUPPORTED_GRIDS array')
  return values
}
test('grid whitelist matches the published schema and the core crate', () => {
  const here = import.meta.dirname
  const schema = readFileSync(join(here,'../../../schemas/project.schema.json'),'utf8')
  const row = JSON.parse(schema).$defs.row.properties
  const published = row.grid.enum
  for (const key of ['tabletGrid','mobileGrid']) assert.deepEqual(row[key].enum,published)
  const model = join(here,'../src/model.ts')
  assert.deepEqual(declaredGrids(model),published)
  const core = join(here,'../../../crates/ui-manager-core/src/lib.rs')
  assert.deepEqual(rustGrids(readFileSync(core,'utf8')),published)
  const stray = gridLiterals(model).filter(grid => !published.includes(grid))
  assert.deepEqual(stray,[],'model.ts lists no grid outside the schema')
  const desktop = join(here,'../../../apps/desktop/src/workbench/model.ts')
  assert.deepEqual(declaredGrids(desktop),published)
  const desktopStray = gridLiterals(desktop).filter(grid => !published.includes(grid))
  assert.deepEqual(desktopStray,[],'desktop model.ts lists no grid outside the schema')
  for (const grid of published) assert.deepEqual(rowSpans({grid},1024),grid.split('+').map(Number))
})
