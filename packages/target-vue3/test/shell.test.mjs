import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {shellLayout} from '../dist/layout.js'
import {build, inspect} from '../dist/index.js'
import {copy, read, save, settings} from './compiler.support.mjs'

test('grouped navigation escapes names and preserves standalone links and first appearance', t => {
  const root = copy(t)
  const project = settings(root)
  const group = 'B & "Q" \'X\''
  project.appShell.navigation = [
    {id:'first',label:'First & start',route:'/orders',group},
    {id:'loose',label:'Loose',route:'/orders'},
    {id:'last',label:'Last',route:'/orders',group:'A'},
    {id:'second',label:'Second',route:'/orders',group},
  ]
  save(root, project)
  build(root)
  const shell = read(root,'src/ui-gen/app-shell.layout.vue')
  const escaped = 'B &amp; &quot;Q&quot; &#39;X&#39;'
  assert.deepEqual([...shell.matchAll(/data-nav-group="([^"]+)"/g)].map(m => m[1]),[escaped,'A'])
  assert.ok(shell.includes('<span class="ui-nav-group-label">' + escaped + '</span>'))
  assert.match(shell, /First &amp; start[\s\S]+Second<\/RouterLink>\s*<\/div>\s*<RouterLink to="\/orders">Loose[\s\S]+Last/)
  const css = read(root,'src/ui-gen/layout.css')
  assert.match(css, /\.ui-nav-group \{ display:grid;/)
  assert.doesNotMatch(css, /workbench/)
  assert.deepEqual(build(root).changed, [])
})

test('named navigation and current-view replace the defaults without duplicate slots', () => {
  const project = JSON.parse(readFileSync(new URL('../example/.ui-manager.json',import.meta.url),'utf8'))
  project.appShell.persistentSlots = ['topbar','navigation','current-view','settings']
  const output = shellLayout(project)
  inspect(output,'app-shell.layout.vue')
  assert.deepEqual(Array.from(output.matchAll(/<slot name="([^"]+)"/g),m=>m[1]),project.appShell.persistentSlots)
  assert.ok(output.includes('<main><slot name="current-view" /></main>'))
  assert.match(output,/<slot name="navigation">\s*<nav/)
  assert.equal(output.match(/<nav /g)?.length,1)
})
