// Registered source identities and per-source path rules.
import { readFileSync } from 'node:fs'
import { fail } from './scaffold-spec.mjs'

const evidenceUrl = new URL('../../packages/design-knowledge/extended-evidence.json', import.meta.url)
const originUrl = new URL('./extensions.mjs', import.meta.url)
const EMIL_PATHS = [
  'LICENSE', 'ui-cheatsheet.md', 'performance-cheatsheet.md',
  'skills/review-animations/STANDARDS.md', 'skills/remove-animations/SKILL.md',
  'skills/interrupt-ui/SKILL.md', 'skills/gestures/SKILL.md',
  'skills/fix-layout-shift/SKILL.md', 'skills/fix-layout-shift/CATALOG.md',
  'skills/animation-performance/SKILL.md', 'skills/break-ui/SKILL.md',
  'skills/break-ui/CATALOG.md', 'skills/emil-design-eng/SKILL.md',
]
let cache

function originRows() {
  const text = readFileSync(originUrl, 'utf8')
  const start = text.indexOf('const origin = [')
  const end = text.indexOf('\n]', start)
  if (start < 0 || end < 0) fail('Registered source table not found')
  const rows = [...text.slice(start, end).matchAll(/^\s*(\[.*\]),?\s*$/gm)].map(match => JSON.parse(match[1]))
  if (!rows.length) fail('Registered source table is empty')
  return rows
}

function registry() {
  if (cache) return cache
  const evidence = JSON.parse(readFileSync(evidenceUrl, 'utf8'))
  const map = new Map()
  for (const [id, repo, ref, license] of originRows()) {
    const proof = evidence.sources.find(source => source.id === id)
    if (!proof) fail('Registered evidence missing for ' + id)
    if (proof.ref !== ref || proof.license !== license) fail('Registered source tables disagree for ' + id)
    map.set(id, {
      id, repo, url: 'https://github.com/' + repo, ref, license,
      version: proof.version, author: proof.author,
      licensePath: proof.licensePath, noticePath: proof.noticePath ?? null,
    })
  }
  cache = map
  return map
}

export function registeredSource(id) {
  return registry().get(id) ?? null
}

function allowedRegisteredPath(path, id) {
  if (id === 'scrolltide-skill') return path === 'README.md' || path === 'LICENSE'
  if (id === 'kubai-icons-vue') return /^(packages\/vue\/|licenses\/LICENSE-ICONS$)/.test(path)
  if (id === 'ui-moments') return path === 'LICENSE' || path === 'CREDITS.md' || path.startsWith('gallery/originals/')
  if (id === 'apple-design-skill') return !path.startsWith('references/hig/')
  if (id === 'lucian-uxui') return ['api/v1/en/catalog.tsv', 'README.md', 'LICENSE'].includes(path)
  if (id === 'emil-design-skills') return EMIL_PATHS.includes(path)
  return true
}

function validateRegisteredPaths(id, data) {
  const notice = data.noticePath ? [data.noticePath] : []
  const paths = [data.licensePath, ...notice, ...data.files.map(file => file.path)]
  for (const path of paths) {
    if (!allowedRegisteredPath(path, id)) fail('Registered source ' + id + ': path is not allowed: ' + path)
  }
}

export function validateRegisteredSource(data, id) {
  const expected = registeredSource(id)
  if (!expected) return 'pending-review'
  const actual = {
    url: data.source.url, ref: data.source.ref, license: data.source.license,
    version: data.source.version, author: data.author,
    licensePath: data.licensePath, noticePath: data.noticePath ?? null,
  }
  for (const key of ['url', 'ref', 'license', 'version', 'author', 'licensePath', 'noticePath']) {
    if (actual[key] !== expected[key]) {
      fail('Registered source ' + id + ': ' + key + ' does not match the approved registration')
    }
  }
  validateRegisteredPaths(id, data)
  return 'registered'
}
