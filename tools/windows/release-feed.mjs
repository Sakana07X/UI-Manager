// --generate --installer FILE --pubkey FILE --signature FILE --version VER --url URL --output latest.json
// --verify --installer FILE --pubkey FILE --feed latest.json
import { createHash, createPublicKey, verify } from 'node:crypto'
import { isIP } from 'node:net'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { digest } from './inputs.mjs'

function requireValue(ok, message) {
  if (!ok) throw Error(message)
}

function local(path) {
  requireValue(path && !/^[\\/]{2}/.test(path), 'Local file required')
  return path
}

function read(path, limit = 1024 * 1024) {
  const stat = lstatSync(local(path))
  requireValue(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Invalid release file')
  return readFileSync(path)
}

function decode(text, size) {
  const bytes = Buffer.from(text, 'base64')
  requireValue(bytes.toString('base64') === text && (!size || bytes.length === size), 'Invalid base64 packet')
  return bytes
}

function lines(text, count) {
  const value = text.startsWith('untrusted comment: ') ? text : new TextDecoder('utf8',{fatal:true}).decode(decode(text))
  const rows = value.replace(/\r?\n$/, '').split(/\r?\n/)
  requireValue(rows.length === count && rows[0].startsWith('untrusted comment: '), 'Invalid minisign envelope')
  return rows
}

function checkSignature(bytes, publicKey, signature, version) {
  const packet = decode(lines(publicKey, 2)[1], 42)
  requireValue(packet.subarray(0, 2).equals(Buffer.from('Ed')), 'Expected Ed25519 key')
  const key = createPublicKey({format:'jwk', key:{kty:'OKP', crv:'Ed25519', x:packet.subarray(10).toString('base64url')}})
  const [, body, comment, global] = lines(signature, 4)
  const signed = decode(body, 74)
  const algorithm = signed.subarray(0, 2).toString()
  requireValue(['ED','Ed'].includes(algorithm) && packet.subarray(2, 10).equals(signed.subarray(2, 10)), 'Wrong signing key')
  const payload = algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes
  const proof = signed.subarray(10)
  requireValue(verify(null, payload, key, proof), 'Installer signature rejected')
  requireValue(comment.startsWith('trusted comment: '), 'Missing trusted comment')
  const trusted = comment.slice('trusted comment: '.length)
  const message = Buffer.concat([proof, Buffer.from(trusted)])
  requireValue(verify(null, message, key, decode(global, 64)), 'Trusted comment rejected')
  const fields = trusted.split('\t').filter(field => field.startsWith('version:'))
  requireValue(fields.length === 1 && fields[0] === 'version:' + version, 'Signed version mismatch')
}

function checkVersion(version) {
  const match = typeof version === 'string' && version.match(/^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+([\w.-]+))?$/)
  requireValue(match && match[0] === version, 'Invalid release version')
  for (const number of match.slice(1, 4)) {
    requireValue(!/^0\d/.test(number) && BigInt(number) <= 0xffffffffffffffffn, 'Invalid release version')
  }
  for (const part of [match[4], match[5]].filter(Boolean)) {
    requireValue(part.split('.').every(id => /^[a-zA-Z0-9-]+$/.test(id)), 'Invalid version identifiers')
  }
  requireValue(!match[4]?.split('.').some(id => /^0\d+$/.test(id)), 'Invalid prerelease')
}

function checkUrl(text) {
  requireValue(typeof text === 'string' && /^https:\/\/[^/?#\\\s]+\/[^\s\\?#]+$/.test(text), 'Expected HTTPS download URL')
  const url = new URL(text)
  const host = url.hostname.replace(/\.$/, '')
  requireValue(!url.port && !url.username && !url.password && !isIP(host) && host.includes('.')
    && host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))
    && !/(?:^|\.)(home\.arpa|localhost|local|internal|lan|home)$/.test(host), 'Expected a public host')
  const path = decodeURIComponent(text.slice(text.indexOf('/', 8)))
  requireValue(!/[:\\%\x00-\x1f]|\/\/|(?:^|\/)\.{1,2}(?:\/|$)|^\/(users|home|tmp|private|var|etc|mnt|windows|program files)\//i.test(path),
    'Expected a release path')
}

function validate(feed, bytes, publicKey) {
  // A dynamic response can override the static platform entry in the updater.
  requireValue(Object.keys(feed).sort().join() === 'notes,platforms,pub_date,version'
    && Object.keys(feed.platforms).join() === 'windows-x86_64', 'Expected one static Windows release')
  checkVersion(feed.version)
  requireValue(typeof feed.notes === 'string' && feed.notes.length <= 4096
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(feed.notes), 'Invalid release notes')
  requireValue(typeof feed.pub_date === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(feed.pub_date)
    && Number.isFinite(Date.parse(feed.pub_date)), 'Invalid release metadata')
  const target = feed.platforms['windows-x86_64']
  requireValue(Object.keys(target).sort().join() === 'sha256,signature,url', 'Invalid Windows release')
  checkUrl(target.url)
  requireValue(target.sha256 === digest(bytes), 'Installer SHA-256 mismatch')
  requireValue(typeof target.signature === 'string', 'Missing signature')
  decode(target.signature)
  checkSignature(bytes, publicKey, target.signature, feed.version)
}

function generate(args, bytes) {
  const text = read(args.signature, 16384).toString().trim()
  const signature = text.startsWith('untrusted comment: ') ? Buffer.from(text + '\n').toString('base64') : text
  const platform = {url:args.url, signature, sha256:digest(bytes)}
  return {version:args.version, notes:args.notes ?? '', pub_date:new Date().toISOString(),
    platforms:{'windows-x86_64':platform}}
}

function main() {
  const file = {type:'string'}
  const {values:args} = parseArgs({options:{
    generate:{type:'boolean'}, verify:{type:'boolean'}, installer:file, pubkey:file, feed:file,
    signature:file, version:file, url:file, output:file, notes:file,
  }})
  requireValue(Boolean(args.generate) !== Boolean(args.verify), 'Select --generate or --verify')
  const bytes = read(args.installer, 512 * 1024 * 1024)
  const key = read(args.pubkey, 16384).toString().trim()
  const feed = args.generate ? generate(args, bytes) : JSON.parse(read(args.feed))
  validate(feed, bytes, key)
  const output = JSON.stringify(feed, null, 2) + '\n'
  requireValue(Buffer.byteLength(output) <= 1024 * 1024, 'Feed exceeds limit')
  if (args.generate) writeFileSync(local(args.output), output, {flag:'wx'})
  console.log('Verified release', feed.version, feed.platforms['windows-x86_64'].sha256)
}

try {
  main()
} catch (error) {
  console.error('Release feed rejected:', error.message)
  process.exitCode = 1
}
