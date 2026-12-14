import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '../..')
const read = file => readFileSync(resolve(root, file))
const desktop = file => read('apps/desktop/' + file)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

test('approved logo and favicon stay unchanged; Windows has independent high-DPI RGBA frames', () => {
  assert.equal(hash(read('docs/assets/ui-manager-logo.png')), '37d60ae84c09b1051d26237c5f83dbcd0cb3422060b08ee7cc7e1d3316d905cb')
  const logo = desktop('src/assets/ui-manager-logo.png')
  assert.match(desktop('index.html').toString(), /rel="icon"[^>]*href="\/src\/assets\/ui-manager-logo\.png"/)
  const ico = desktop('src-tauri/icons/icon.ico')
  assert.equal(ico.readUInt32LE(0), 65536)
  assert.equal(hash(logo),'e574743dc4c4c05bdd8c75f1435839535ad666a10713065e3a02e38dfd7f1c3b')
  const sizes = new Set([16,20,24,28,30,32,36,40,48,64,256])
  assert.equal(ico.readUInt16LE(4), sizes.size)
  const end = 6 + 16 * sizes.size
  let offset = end
  for (let i = 6; i < end; i += 16) {
    const size = ico[i] || 256
    assert.ok(sizes.delete(size))
    assert.equal(ico[i], ico[i+1])
    assert.equal(ico.readUInt16LE(i+6), 32)
    assert.equal(ico.readUInt32LE(i+12), offset)
    const count = ico.readUInt32LE(i+8)
    const png = ico.subarray(offset, offset + count)
    assert.equal(png.subarray(0,8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(png.readUInt32BE(16), size)
    assert.equal(png.readUInt32BE(20), size)
    assert.equal(png.readUInt16BE(24), 0x0806)
    if (size === 256) assert.notDeepEqual(png, logo)
    offset += count
  }
  assert.equal(sizes.size, 0)
  assert.equal(offset, ico.length)
})

test('desktop symbols stay bound to the reviewed MIT Tabler source and ship its notice', () => {
  const { source } = JSON.parse(read('registry/core/shared/icons/tabler.index.json'))
  const library = JSON.parse(desktop('src/assets/tool-icons.json'))
  const sheet = desktop('src/assets/tool-icons.svg').toString().replaceAll('\r\n','\n')
  assert.equal(library.license, 'MIT')
  assert.equal(library.source, source.upstreamRef)
  for (const key of ['tarballSha256','iconsSha256','licenseSha256']) {
    assert.equal(library[key], source[key])
  }
  const license = read('registry/core/shared/icons/licenses/tabler.txt')
  assert.equal(hash(license), library.licenseSha256)
  assert.ok(sheet.includes(license.toString().trim()))
  // Changing the selected glyphs requires a fresh comparison against the pinned upstream bodies.
  assert.equal(hash(sheet), '086398f8f3147c0b8089b11885fd0a8aeb05a9eaec859e02d2621e479a9d3d52')
  const ids = [...sheet.toString().matchAll(/<symbol id="(tabler:[a-z0-9-]+)"/g)].map(m => m[1])
  assert.deepEqual(ids.sort(), Object.values(library.glyphs).sort())
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(['minimize','maximize','restoreWindow','close'].map(key => library.glyphs[key]),
    ['tabler:minus','tabler:square','tabler:box-multiple','tabler:x'])
  const brief = JSON.parse(desktop('.ui-manager.json'))
  assert.equal(brief.icons.pack,'tabler')
  assert.equal(brief.icons.demo,false)
  assert.ok(desktop('src/ui-gen/icons-sprite.svg').includes(license.toString().trim()))
})
