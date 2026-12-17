import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

const script = resolve(import.meta.dirname, 'release-feed.mjs')
const scratch = resolve(import.meta.dirname, '../../.tmp')
mkdirSync(scratch, {recursive:true})
const fixtures = mkdtempDisposableSync(join(scratch, 'feed-'))
test.after(() => fixtures.remove())
const bytes = randomBytes(100)
const url = 'https://example.invalid/release/setup.exe'
const version = '1.2.3-beta.1+build'
const b64 = value => Buffer.from(value).toString('base64')
const sha = value => createHash('sha256').update(value).digest('hex')

function signed(algorithm, trusted) {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519')
  const id = randomBytes(8)
  const raw = publicKey.export({format:'der',type:'spki'}).subarray(-32)
  const key = b64(Buffer.concat([Buffer.from('Ed'), id, raw]))
  const payload = algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes
  const signature = sign(null, payload, privateKey)
  const packet = b64(Buffer.concat([Buffer.from(algorithm), id, signature]))
  const global = sign(null, Buffer.concat([signature, Buffer.from(trusted)]), privateKey)
  return {
    key:'untrusted comment: temporary\n'+key+'\n',
    sig:'untrusted comment: fixture\n'+packet+'\ntrusted comment: '+trusted+'\n'+b64(global)+'\n',
  }
}

function fixture(algorithm='Ed', trusted='timestamp:1\tversion:'+version) {
  const cwd = join(fixtures.path,randomBytes(8).toString('hex'))
  mkdirSync(cwd)
  const write = (file, data) => writeFileSync(join(cwd,file), data)
  const read = () => JSON.parse(readFileSync(join(cwd,'latest.json')))
  const pair = signed(algorithm, trusted)
  write('key.pub', algorithm === 'ED' ? pair.key : b64(pair.key))
  write('setup.exe.sig', algorithm === 'ED' ? pair.sig : b64(pair.sig))
  write('setup.exe', bytes)
  const common = {installer:'setup.exe',pubkey:'key.pub'}
  const options = {...common,signature:'setup.exe.sig',version,url,output:'latest.json'}
  function run(mode, args, ok) {
    const flags = Object.entries(args).flatMap(([key,value]) => value == null ? [] : ['--'+key,value])
    const result = spawnSync(process.execPath,[script,mode,...flags],{cwd,encoding:'utf8',windowsHide:true})
    assert.equal(result.status,ok ? 0 : 1,result.stderr)
  }
  function reject(changes) {
    const before = readdirSync(cwd)
    run('--generate',{...options,...changes},false)
    assert.deepEqual(readdirSync(cwd),before)
    assert(!existsSync(join(cwd,'latest.json')))
  }
  const generate = () => run('--generate',options,true)
  const verify = ok => run('--verify',{...common,feed:'latest.json'},ok)
  return {write,read,generate,verify,reject,options,pair}
}

for (const algorithm of ['Ed','ED']) {
  test(algorithm+' signed installer and trusted version round trip', () => {
    const f = fixture(algorithm)
    f.generate()
    f.verify(true)
    const feed = f.read()
    assert.equal(feed.version,version)
    assert.equal(feed.platforms['windows-x86_64'].sha256,sha(bytes))
    f.write('latest.json',JSON.stringify({...feed,version:'1.2.4'}))
    f.verify(false)
    f.write('latest.json',JSON.stringify(feed))
    f.write('setup.exe','changed')
    f.verify(false)
    feed.platforms['windows-x86_64'].sha256 = sha('changed')
    f.write('latest.json',JSON.stringify(feed))
    f.verify(false)
  })
}

test('verification rejects changed digest, URL, comment, signature or key', () => {
  const f = fixture()
  f.generate()
  const feed = f.read()
  const target = feed.platforms['windows-x86_64']
  f.write('latest.json',JSON.stringify({...feed,url:'file:///setup.exe',signature:target.signature}))
  f.verify(false)
  const changed = b64(f.pair.sig.replace('timestamp:1','timestamp:2'))
  for (const edit of [{sha256:sha('changed')},{url:'file:///setup.exe'},{signature:changed},{signature:'bad'}]) {
    const platforms = {'windows-x86_64':{...target,...edit}}
    f.write('latest.json',JSON.stringify({...feed,platforms}))
    f.verify(false)
  }
  f.write('latest.json',JSON.stringify(feed))
  f.write('key.pub',fixture().pair.key)
  f.verify(false)
})

test('missing arguments or invalid release URLs never create output', () => {
  const f = fixture()
  for (const key of Object.keys(f.options)) f.reject({[key]:undefined})
  for (const url of ['http://example.invalid/a','file:///setup.exe','https://localhost./a',
    'https://home.arpa/a','https://x.home.arpa/a','https://x.internal/a','https://example.invalid:8443/a',
    'https://x.localhost/a','https://x.local/a','https://x.lan/a','https://x.home/a',
    'https://127.1/a','https://[::1]/a','https://[::ffff:127.0.0.1]/a','https://0x7f000001/a',
    'https://user@example.invalid/a','https://example.invalid/%43%3A%5Cprivate',
    'https://example.invalid/home/private/a','https://example.invalid/../a','https://server/share/a']) {
    f.reject({url})
  }
  f.write('setup.exe','tampered')
  f.reject({})
})

test('release notes allow line breaks but reject oversized or unsafe text', () => {
  const f = fixture()
  const invalid = ['a'.repeat(4097),'before\x1bafter','\x7f','\x85']
  for (const notes of invalid) f.reject({notes})
  f.options.notes = 'a'.repeat(4093) + '\r\n\t'
  f.generate()
  f.verify(true)
  const feed = f.read()
  for (const notes of [...invalid,null,42]) {
    f.write('latest.json',JSON.stringify({...feed,notes}))
    f.verify(false)
  }
})

test('requires exactly one authenticated strict semantic version', () => {
  for (const version of ['01.0.0','1.2','v1.2.3','1.2.3-01','1.2.3+a..b','1.2.3-_','1.2.3+']) {
    fixture('Ed','version:'+version).reject({version})
  }
  for (const comment of ['timestamp:1','file:version:'+version,'version:'+version+'\tversion:9.9.9']) {
    fixture('Ed',comment).reject({})
  }
  fixture().reject({version:'1.2.4'})
})
