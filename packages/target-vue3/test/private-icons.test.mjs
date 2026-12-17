import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {icons} from '../dist/icons.js'

const bsd=readFileSync(new URL('../../../tools/windows/licenses/alloc-stdlib.txt',import.meta.url),'utf8')
const clauses={
  'MIT':'Permission is hereby granted, free of charge. Provided "as is" without warranty.',
  'Apache-2.0':'Apache License,\n Version 2.0\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n2. Grant of Copyright License.',
  'BSD-2-Clause':bsd.replace(/^3\. [^\r\n]+\r?\n/m,''),
  'BSD-3-Clause':bsd,
  'ISC':'Permission to use, copy, modify, and/or distribute this software.\nTHE AUTHOR DISCLAIMS ALL WARRANTIES.',
  'CC-BY-4.0':'Creative Commons Attribution 4.0 International Public License\nBy exercising the Licensed Rights.\nSection 3 – License Conditions.',
}

test('private sprites preserve the supplied attribution for each license', () => {
  const render=rights=>{
    const read=()=>'<!-- '+JSON.stringify(rights)+' -->\n<svg><path/></svg>'
    return icons({icons:{}},new Set(['custom:mark']),{read})['icons-sprite.svg']
  }
  assert.doesNotMatch(render({license:'owned',author:'Ada'}),/metadata/)
  for (const [license,body] of Object.entries(clauses)) {
    const notice='Copyright Ada & <Team>\u2028Attribution\u2029'+body
    const sprite=render({license,author:'Ada',notice})
    assert.ok(sprite.includes('<metadata>Copyright Ada &amp; &lt;Team&gt;\u2028Attribution\u2029'+body+'</metadata>'))
    assert.doesNotMatch(sprite,/\bMIT\b/)
    const marker=body.match(/^Redistribution .+$/m)?.[0] ?? body.split('\n')[0]
    assert.throws(()=>render({license,author:'Ada',notice:'Ada '+marker}),/notice/)
    assert.throws(()=>render({license,author:'Ada'}),/notice/)
    assert.throws(()=>render({license,author:'Other',notice}),/notice/)
  }
  assert.throws(()=>render({license:'BSD-2-Clause',author:'Dropbox',notice:bsd}),/notice/)
  assert.throws(()=>render({license:'BSD-3-Clause',author:'Dropbox',notice:clauses['BSD-2-Clause']}),/notice/)
  assert.throws(()=>render({license:'unknown',author:'Ada',notice:'Ada'}),/notice/)
})
