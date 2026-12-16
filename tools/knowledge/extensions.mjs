// Only reviewed, non-executable records. This file does not download or run upstream code.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, realpathSync, lstatSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = realpathSync(resolve(import.meta.dirname, '../..'))
const base = 'packages/design-knowledge/'
const evidenceRoot = 'target/knowledge-evidence-v2/'
// Pinned upstream identities, not a remote fetch list.
const origin = [
  ["ui-ux-pro-max","nextlevelbuilder/ui-ux-pro-max-skill","a38d04c3d5c298c851dbe5e6ee1965ee3de42cb5","MIT"],
  ["modern-web-guidance","GoogleChrome/modern-web-guidance","583b65a74d801452949eee62242c1e432b804b1e","Apache-2.0"],
  ["meta-astryx","meta/astryx","1809c3b178b085c80d99a14c80a764270dae0e74","MIT"],
  ["stitch-skills","google-labs-code/stitch-skills","953d8f86cb1d19517afc93350e376b56778ee73e","Apache-2.0"],
  ["unslop","heydamir/unslop","896748a3220f50b16070b065941d9abba9e9b4f3","CC-BY-4.0"],
  ["ui-polish","lipeiyu898-hub/ui-polish","1131843e5f3e76c86e1e5bcb33ec2496eb55c668","MIT"],
  ["apple-design-skill","dickwu/apple-design-skill","244c4464ceac61de5aedbf5e406fe4734bade999","MIT"],
  ["kubai-icons-vue","kubai087/kubai-icons","e3d9896061d564325def60f0a2e8be1131af212a","MIT"],
  ["reka-ui","unovue/reka-ui","0259b2b67eeb664887d52924a0160a57a5ecaa95","MIT"],
  ["motion-v","motiondivision/motion-vue","b686c11b5a8bb9a2c5625ab4a9b0c8247c80d87e","MIT"],
  ["uiverse-galaxy","uiverse-io/galaxy","adbd2adde0a299a3956ea288fb444ec01891ca41","MIT"],
  ["ui-moments","guanmo-ai/ui-moments","a82d4693aa965034e676f0abf3bd4fcbdac8243c","MIT"],
  ["animation-handbook","matinmonshizadeh/animation-handbook","02ef1f4dd387203d696a925f856fc8217309f8fa","MIT"],
  ["sakuga-vfx","finktheartist/sakuga-vfx","7528b254aad27dbb60273ad37961457139da6680","MIT"],
  ["pixelfx","patch-gg/pixelfx","5294518ce7c72e48b6100a744596e0acf57f2826","MIT"],
  ["bilal-liquid-glass","bilalgursen/liquid-glass","ce60ac1563d41a28db965233eeb793e6608b7774","MIT"],
  ["glisse","0kzh/glisse","91ea5e93786588b57c952ba28add1a4192caecc0","MIT"],
  ["scrolltide-skill","scrolltide/ai-studio-skill","c8f31ea93ee21ffc1531f7acdcc9a76d9775f062","MIT"],
  ["lucian-uxui","Seokwoooo/lucian-uxui-prompt","8749838ddc0987a0f7356ba9e2968fe419e7e06a","MIT"],
  ["emil-design-skills","emilkowalski/skills","8660acef2380863cd8a6f40febd208e4f396d0d2","MIT"],
]
const kinds = {
  layout: ['页面布局', 'Screen layouts'], motion: ['动效', 'Motion'],
  interaction: ['交互', 'Interaction'], review: ['界面审查', 'Design review'],
  workflow: ['设计流程', 'Workflow'], material: ['材质', 'Materials'], icon: ['图标行为', 'Icon behavior']
}
const hash = data => createHash('sha256').update(data).digest('hex')
const serialize = data => Buffer.from(JSON.stringify(data, null, 2) + '\n')
function file(name) {
  const path = join(root, name)
  assert.equal(realpathSync(path), path)
  const stat = lstatSync(path)
  assert(stat.isFile() && stat.size > 0 && stat.size <= 4 * 1024 * 1024, name)
  return readFileSync(path)
}
function keys(value, mandatory, optional = '') {
  const required = mandatory.split(' ')
  assert(value && typeof value === 'object' && !Array.isArray(value))
  assert(required.every(k => Object.hasOwn(value,k)), 'Missing field: '+required.find(k => !Object.hasOwn(value,k)))
  const allowed = [...required,...optional.split(' ').filter(Boolean)]
  for (const key of Object.keys(value)) assert(allowed.includes(key),'Unexpected field: '+key)
}
function line(value) {
  assert(typeof value === 'string' && value.trim() && value.length < 1500, 'Missing text')
  assert(!/[\x00-\x1f]|<\s*\/?(?:script|iframe|object|embed|link)\b|javascript:|(?:https?|file):\/\/|[a-z]:\\|private\.invalid/i.test(value),'Unexpected executable content or link')
}
function translated(value) {
  keys(value,'zh en')
  line(value.zh)
  line(value.en)
  assert(/\p{Script=Han}/u.test(value.zh) && /[a-z]/i.test(value.en),'Expected Chinese and English')
}
function pathAllowed(path, id) {
  assert.match(path, /^[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)*$/)
  assert(!path.split('/').some(v => v.startsWith('.') || v.endsWith('.')), 'Unsafe relative path')
  // Keep the entire restricted library out, including its index.
  if (id==='scrolltide-skill') assert.equal(path==='README.md'||path==='LICENSE',true,'Disallowed path')
  if (id==='kubai-icons-vue') assert(/^(packages\/vue\/|licenses\/LICENSE-ICONS$)/.test(path),'Disallowed path')
  if (id==='ui-moments') assert(path==='LICENSE'||path==='CREDITS.md'||path.startsWith('gallery/originals/'),'Disallowed path')
  if (id==='apple-design-skill') assert(!path.startsWith('references/hig/'),'Disallowed path')
  if (id==='lucian-uxui') assert(['api/v1/en/catalog.tsv','README.md','LICENSE'].includes(path),'Disallowed path')
  if (id==='emil-design-skills') assert([
    'LICENSE','ui-cheatsheet.md','performance-cheatsheet.md','skills/review-animations/STANDARDS.md',
    'skills/remove-animations/SKILL.md','skills/interrupt-ui/SKILL.md','skills/gestures/SKILL.md',
    'skills/fix-layout-shift/SKILL.md','skills/fix-layout-shift/CATALOG.md',
    'skills/animation-performance/SKILL.md','skills/break-ui/SKILL.md','skills/break-ui/CATALOG.md',
    'skills/emil-design-eng/SKILL.md'
  ].includes(path),'Disallowed path')
}
const baseline = file(base+'catalog.json')
assert.equal(hash(baseline),'55c2507941184387db385ac2248fd521f5bd0e062ef25693c1efbf58f40d9a73')
const scenarios = new Set(JSON.parse(baseline).entries.filter(v=>v.kind==='scenario').map(v=>v.id))
export function validateExtension(id, data, raw = false) {
  const pin = origin.find(row=>row[0]===id)
  assert(pin,'Unapproved source: '+id)
  const [,repo,ref,license] = pin
  keys(data,'schemaVersion source author licensePath files entries','noticePath')
  assert.equal(data.schemaVersion,1)
  const source = data.source
  keys(source,'id name url version ref license coverage')
  const url = 'https://github.com/'+repo
  assert.deepEqual([source.id,source.url,source.ref,source.license],[id,url,ref,license])
  line(data.author)
  line(source.name)
  translated(source.coverage)
  assert.match(source.version,/^(?:[a-f0-9]{12}|v?\d+\.\d+\.\d+)$/)
  if (source.version.length===12) assert.equal(source.version,ref.slice(0,12))
  if (id==='apple-design-skill' || id==='pixelfx') assert.equal(data.noticePath,'NOTICE.md')
  assert.equal(data.licensePath,id==='kubai-icons-vue'?'licenses/LICENSE-ICONS':'LICENSE')
  pathAllowed(data.licensePath,id)
  if (data.noticePath) pathAllowed(data.noticePath,id)
  const paths = evidencePaths(id,data,raw)
  const ids = new Set()
  assert(Array.isArray(data.entries) && data.entries.length>0)
  for (const entry of data.entries) {
    validateEntry(entry,id,paths,url+'/blob/'+ref+'/')
    assert(!ids.has(entry.id),'Duplicate ID '+entry.id)
    ids.add(entry.id)
  }
}
function evidencePaths(id,data,raw) {
  assert(Array.isArray(data.files) && data.files.length>0)
  const paths = new Map()
  for (const f of data.files) {
    keys(f,'path sha256')
    pathAllowed(f.path,id)
    assert(!paths.has(f.path),'Duplicate evidence path')
    assert.match(f.sha256,/^[a-f0-9]{64}$/)
    let lines = Infinity
    if (raw) {
      const bytes = file(evidenceRoot+id+'/'+f.path)
      assert.equal(hash(bytes),f.sha256, f.path)
      lines = bytes.toString().trimEnd().split('\n').length
    }
    paths.set(f.path,lines)
  }
  return paths
}
function validateEntry(entry,id,paths,prefix) {
  keys(entry,'id sourceId kind topicId sourceCategory sourceCategoryLabel sourceKey url title when recommendation counterexample tags appliesTo','sections timing geometry')
  assert.match(entry.id,/^[a-z][a-z0-9-]{1,95}$/)
  assert.equal(entry.sourceId,id)
  assert(Object.hasOwn(kinds,entry.kind) && entry.topicId===entry.kind,'Unexpected category')
  for (const key of ['sourceCategoryLabel','title','when','recommendation','counterexample']) translated(entry[key])
  line(entry.sourceCategory)
  line(entry.sourceKey)
  assert(entry.url.startsWith(prefix),'Unpinned locator')
  const match = /^([^#]+)#L([1-9][0-9]*)(?:-L([1-9][0-9]*))?$/.exec(entry.url.slice(prefix.length))
  assert(match && paths.has(match[1]),'Unknown file locator '+entry.url)
  const end=Number(match[3]||match[2])
  assert(Number(match[2])<=end && end<=paths.get(match[1]),'Invalid source line: '+entry.url)
  assert(Array.isArray(entry.tags) && entry.tags.length>0)
  entry.tags.forEach(line)
  assert(Array.isArray(entry.appliesTo) && entry.appliesTo.every(id=>scenarios.has(id)),'Unknown scenario in '+entry.id)
  if (entry.sections) {
    assert(entry.kind==='layout' && Array.isArray(entry.sections) && entry.sections.length>0)
    entry.sections.forEach(translated)
  }
  if (entry.geometry) validateGeometry(entry)
  if (entry.timing) {
    assert.equal(entry.kind,'motion')
    keys(entry.timing,'trigger duration easing')
    Object.values(entry.timing).forEach(line)
  }
}
function validateGeometry(entry) {
  assert(Array.isArray(entry.geometry) && entry.geometry.length===entry.sections?.length)
  for (const box of entry.geometry) {
    keys(box,'key cols rows')
    line(box.key)
    for (const v of [box.cols,box.rows]) assert(Number.isInteger(v) && v>=1 && v<=12)
  }
}

function extension(id, raw) {
  const prefix = base+'extensions/'+id+'/'
  const manifest = file(prefix+'manifest.json')
  const data = JSON.parse(manifest)
  validateExtension(id,data,raw)
  const {source,author,licensePath,noticePath,files,entries} = data
  const names = ['LICENSE.txt','NOTICE.md']
  if (noticePath) names.push('UPSTREAM-NOTICE.txt')
  assert.deepEqual(readdirSync(join(root,prefix)).sort(),[...names,'manifest.json'].sort())
  const assets = names.map(name=>[prefix+name,file(prefix+name)])
  const [license,notice,original] = assets.map(([,bytes])=>bytes)
  assert(notice.toString().includes(source.ref),'Notice must refer to the immutable revision')
  if (raw) {
    assert.deepEqual(license,file(evidenceRoot+id+'/'+licensePath),'Raw license differs: '+id)
    if (noticePath) assert.deepEqual(original,file(evidenceRoot+id+'/'+noticePath),'Raw notice differs: '+id)
  }
  const proof = {id,ref:source.ref,version:source.version,license:source.license,author,
    manifestSha256:hash(manifest),licensePath,licenseSha256:hash(license),noticeSha256:hash(notice),
    ...(noticePath?{noticePath,upstreamNoticeSha256:hash(original)}:{}),files}
  return {source,entries,proof,assets}
}
function mergeSource(catalog,id,extra) {
  const src = catalog.sources.find(v=>v.id===id)
  if (src) {
    // The original description remains intact for the baseline release.
    for (const key of ['name','url','ref','version','license']) assert.equal(src[key],extra.source[key])
    assert.equal(extra.proof.licenseSha256,hash(file(base+'licenses/'+id+'.txt')))
    for (const lang of ['zh','en']) {
      src.coverage[lang] = src.coverage[lang].split(/。|\.(?: |$)/u)[0] +
        (lang==='zh'?'。扩展：':'. Additional coverage: ') + extra.source.coverage[lang]
    }
  } else catalog.sources.push(extra.source)
  const merged = src ?? extra.source
  merged.author = extra.proof.author
  merged.licensePath = extra.proof.licensePath
}
function combined(raw) {
  const catalog = JSON.parse(baseline)
  const ids = new Set(catalog.entries.map(v=>v.id))
  const sources = []
  const assets = []
  const path = join(root,base,'extensions')
  assert.deepEqual(readdirSync(path).sort(),origin.map(([id])=>id).sort(),'Unexpected or missing source')
  for (const [id] of origin) {
    const extra = extension(id,raw)
    mergeSource(catalog,id,extra)
    for (const row of extra.entries) {
      assert(!ids.has(row.id),'Duplicate ID '+row.id)
      ids.add(row.id)
      catalog.entries.push(row)
    }
    sources.push(extra.proof)
    assets.push(...extra.assets)
  }
  for (const [id,[zh,en]] of Object.entries(kinds)) {
    if (catalog.entries.some(v=>v.topicId===id)) {
      assert(!catalog.topics.some(t=>t.id===id),'Conflicting topic '+id)
      catalog.topics.push({id,title:{zh,en}})
    }
  }
  const bytes = serialize(catalog)
  assert(bytes.length<2*1024*1024,'Unexpected catalog size')
  const proof = serialize({schemaVersion:1,baselineSha256:hash(baseline),catalogSha256:hash(bytes),sources})
  return {bytes,proof,assets}
}

const reviewed = '421a5e12a6c9d33ac701e3e713a2a5ce93926ff176746e0a513f1b3e8f279db4'
export function verifiedExtensions() {
  const proof = file(base+'extended-evidence.json')
  assert.equal(hash(proof),reviewed,'Extension evidence was not reviewed')
  const result = combined(false)
  assert.equal(hash(result.proof),reviewed,'Extension bytes differ from review')
  const bytes = file(base+'extended.json')
  assert.equal(hash(result.bytes),hash(bytes),'Combined catalog differs from review')
  return [[base+'extended.json',bytes], ...result.assets]
}

function inspect() {
  for (const id of readdirSync(join(root,base,'extensions'))) {
    try {
      const {entries,proof} = extension(id,true)
      console.log(id,entries.length,proof.manifestSha256)
    } catch (error) {
      console.error(id,error.message)
      process.exitCode=1
    }
  }
}
function run(mode) {
  if (mode==='--inspect') return inspect()
  const rewrite = mode==='--raw' && process.argv[3]==='--write'
  if (mode==='--lock' || rewrite) {
    const {bytes,proof} = combined(true)
    const outputs = [['extended.json',bytes],['extended-evidence.json',proof]]
    if (rewrite) outputs.forEach(([name])=>file(base+name))
    for (const [name,data] of outputs) {
      writeFileSync(join(root,base,name),data,{flag:rewrite?'w':'wx'})
      console.log(name,hash(data))
    }
  } else {
    assert(!mode || mode==='--raw')
    if (mode) assert.equal(hash(combined(true).proof),reviewed)
    console.log(verifiedExtensions().length,'reviewed files')
  }
}
if (import.meta.main) run(process.argv[2])
