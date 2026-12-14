import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {shellLayout} from '../dist/layout.js'
import {inspect} from '../dist/index.js'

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
