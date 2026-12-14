// One immutable source. Only the Windows icon set trims the outer transparent margin.
const assert = require('node:assert/strict')
const {dirname, join} = require('node:path')
const {existsSync, mkdirSync, readFileSync, writeFileSync} = require('node:fs')
const {confined, digest, native, root, run} = require('./inputs.mjs')

const original = confined(root, join(root, 'docs/assets/ui-manager-logo.png'))
const sha = '37d60ae84c09b1051d26237c5f83dbcd0cb3422060b08ee7cc7e1d3316d905cb'
assert.equal(digest(readFileSync(original)), sha, 'Review the changed brand original first')

// Keep the titlebar and favicon on the full canvas. The 1422px-wide mark
// occupies ~88% of a 1616px square; retain the soft lower halo as well.
// Include common fractional scaling steps for 16px and 24px Windows surfaces.
const sizes = [256, 64, 48, 40, 36, 32, 30, 28, 24, 20, 16]
const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
const [renderer, ...frames] = run(powershell, ['-NoProfile','-NonInteractive','-Command', `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$source=[Drawing.Image]::FromFile($env:UI_MANAGER_LOGO)
try {
  if($source.Width -ne 2048 -or $source.Height -ne 2048){throw 'Unexpected brand dimensions'}
  $nativeFrame=$false
  foreach ($size in @(256,${sizes.join(',')})) {
    $target=[Drawing.Bitmap]::new($size,$size,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $surface=[Drawing.Graphics]::FromImage($target)
    $output=[IO.MemoryStream]::new()
    try {
      $surface.CompositingMode=[Drawing.Drawing2D.CompositingMode]::SourceCopy
      $surface.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $surface.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $dest=[Drawing.Rectangle]::new(0,0,$size,$size)
      if ($nativeFrame) {
        $surface.DrawImage($source,$dest,216,216,1616,1616,[Drawing.GraphicsUnit]::Pixel)
        # Half-opacity edges, allowing for a pixel of rounding per dimension.
        $mid=[int]($size/2)
        $width=0; $height=0
        for ($i=0; $i -lt $size; $i++) {
          if ($target.GetPixel($i,$mid).A -ge 128) { $width++ }
          if ($target.GetPixel($mid,$i).A -ge 128) { $height++ }
        }
        if ([Math]::Abs($width-$size*0.88) -gt 1 -or [Math]::Abs($height-$size*0.88) -gt 1) {
          throw 'Unexpected optical icon size'
        }
      } else {
        $surface.DrawImage($source,$dest,0,0,$source.Width,$source.Height,[Drawing.GraphicsUnit]::Pixel)
        $nativeFrame=$true
      }
      $target.Save($output,[Drawing.Imaging.ImageFormat]::Png)
      [Convert]::ToBase64String($output.ToArray())
    } finally { $output.Dispose(); $surface.Dispose(); $target.Dispose() }
  }
} finally { $source.Dispose() }
`], {env:{...process.env, UI_MANAGER_LOGO:original}}).trim().split(/\r?\n/).map(s => Buffer.from(s, 'base64'))

// The renderer uses its approved, uncropped PNG independent of native framing.
assert.equal(digest(renderer),'e574743dc4c4c05bdd8c75f1435839535ad666a10713065e3a02e38dfd7f1c3b')
assert.equal(frames.length, sizes.length)
const header = Buffer.alloc(6 + frames.length * 16)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(frames.length, 4)
let offset = header.length
frames.forEach((png, i) => {
  const size = sizes[i]
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(png.readUInt32BE(16), size)
  assert.equal(png.readUInt32BE(20), size)
  assert.equal(png.readUInt16BE(24), 0x0806, 'Expected 8-bit RGBA')
  const base = 6 + i * 16
  header[base] = header[base + 1] = size === 256 ? 0 : size
  header.writeUInt16LE(1, base + 4)
  header.writeUInt16LE(32, base + 6)
  header.writeUInt32LE(png.length, base + 8)
  header.writeUInt32LE(offset, base + 12)
  offset += png.length
})

const ico = Buffer.concat([header, ...frames])
const legacy = new Set([
  '434d35645dd3ed7f64497dcebba6a8fbe4a749511427303d8825c2f009d4804f',
  '66619d56dfff1e67559b1cfabb654617a963a458d6b04fa4e077d920c3383ddb',
])
const outputs = [
  {path:join(native, 'icons/icon.ico'), data:ico, replace:legacy},
  {path:join(root, 'apps/desktop/src/assets/ui-manager-logo.png'), data:renderer},
]
for (const {path, data, replace} of outputs) {
  confined(root, path)
  if (existsSync(path)) {
    const before = readFileSync(path)
    assert(before.equals(data) || replace?.has(digest(before)), 'Unexpected desktop brand asset')
  }
}
for (const {path, data} of outputs) {
  mkdirSync(dirname(path), {recursive:true})
  if (!existsSync(path)) writeFileSync(path, data, {flag:'wx'})
  else if (!readFileSync(path).equals(data)) writeFileSync(path, data)
  assert.equal(digest(readFileSync(path)), digest(data))
}
console.log(JSON.stringify({original:sha, sizes, ico:digest(ico), png:digest(renderer)}))
