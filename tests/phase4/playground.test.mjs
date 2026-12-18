import assert from 'node:assert/strict'
import test from 'node:test'
import {materialCss,materialSettings,materialTokens,settings} from '../../apps/desktop/src/library/playground/settings.ts'

test('material controls share bounded tokens with the CSS export and solid fallback',()=>{
  const material=materialSettings({blur:44,radius:-1,opacity:5})
  assert.deepEqual(materialTokens(material),{'--blur':'32px','--radius':'0px','--opacity':'20%'})
  assert.deepEqual(materialSettings({blur:0,radius:40,opacity:110}),{blur:0,radius:32,opacity:100})
  const css=materialCss(material)
  assert.match(css,/--blur: 32px; --radius: 0px; --opacity: 20%/)
  assert.match(css,/@supports .*backdrop-filter/)
})

test('motion presets keep source timing within preview bounds and accept only known curves',()=>{
  const sample=(duration,easing)=>settings({id:'drawer',timing:{duration,easing}},false)
  assert.equal(sample('40–100ms','linear').duration,70)
  assert.equal(sample('80ms / 180ms','ease').duration,80)
  assert.equal(sample('700ms','none').duration,600)
  assert.equal(sample('20ms','unknown').duration,40)
  assert.equal(sample('120ms','url(example)').easing,'ease-out')
})
