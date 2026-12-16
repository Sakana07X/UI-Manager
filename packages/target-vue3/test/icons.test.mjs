import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {icons} from '../dist/icons.js'
import {source} from '../dist/assets.js'

const root = fileURLToPath(new URL('../example',import.meta.url))
test('all four offline packs: upstream paths, dimensions, matched licenses and no demo substitutions', () => {
  for (const pack of ['lucide','tabler','ph','heroicons']) {
    const assets = source(root)
    const index = assets.json('icons/' + pack + '.index.json')
    const names = Object.keys(index.icons).map(id => pack + ':' + id)
    assert.equal(names.length,60)
    const sprite = icons({icons:{pack}},new Set(names),assets)['icons-sprite.svg']
    assert.equal(sprite.match(/<symbol /g)?.length,60)
    assert.ok(sprite.includes('<metadata>' + index.source.upstreamRef))
    assert.ok(sprite.includes('viewBox="' + index.viewBox + '"'))
    assert.ok(sprite.includes(pack === 'ph' ? 'fill="currentColor" stroke="none"' :
      'stroke="currentColor" stroke-width="' + index.strokeWidth + '"'))
    for (const [id,icon] of Object.entries(index.icons)) {
      assert.ok(sprite.includes('id="' + pack + ':' + id + '"'))
      assert.ok(sprite.includes('d="' + icon.d + '"'), pack + ':' + id)
    }
    assert.deepEqual(assets.snapshot().assets.map(item => item.path).sort(),
      ['icons/' + pack + '.index.json','icons/licenses/' + pack + '.txt'].sort())
  }
})
