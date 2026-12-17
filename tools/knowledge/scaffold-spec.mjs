// Offline templates and structural rules for scaffolded knowledge extensions.
import { readFileSync } from 'node:fs'

export const LICENSES = ['MIT', 'Apache-2.0', 'CC-BY-4.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC']
export const KINDS = {
  layout: ['页面布局', 'Screen layouts'], motion: ['动效', 'Motion'],
  interaction: ['交互', 'Interaction'], review: ['界面审查', 'Design review'],
  workflow: ['设计流程', 'Workflow'], material: ['材质', 'Materials'], icon: ['图标行为', 'Icon behavior'],
}
export const PLACEHOLDER_MARKER = 'SCAFFOLD-LICENSE-PLACEHOLDER'
const UNSAFE_LINE = /[\x00-\x1f]|<\s*\/?(?:script|iframe|object|embed|link)\b|javascript:|(?:https?|file):\/\/|[a-z]:[\\/]|private\.invalid/i
const LOCAL_PATH = /(?:^|[^A-Za-z0-9._-])\/(?:root|@fs|Users|home|tmp|var|etc|opt|usr|mnt|srv|proc|sys|dev|run|bin|sbin|lib|private|Library|Applications)\/|(?:^|[^A-Za-z0-9+.-])[A-Za-z]:[\\/]|(?:^|[\s("'`])\\\\[A-Za-z0-9._-]+\\/i
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/
const SCRIPT = /<\s*\/?(?:script|iframe|object|embed|link)\b/i
const UNSAFE_SCHEME = /\b(?:javascript|vbscript):|\b(?:data|file):\/\//i
const RELATIVE_PATH = /^[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)*$/
const PUBLIC_PATH = /^[a-z0-9._/-]+$/i
export const PUBLIC_DOT_ALLOWED = new Set(['.gitattributes', '.gitignore', '.github', '.ui-manager', '.ui-manager.json'])
export const RESTRICTED_SEGMENTS = /^(?:node_modules|dist|build|out|coverage|private|overrides|secrets?|staging|benchmarks|skills)$/i
const PUBLIC_ROOTS = /^(?:\.(?:gitattributes|gitignore|github)|apps|biome\.json|Cargo\.(?:lock|toml)|clippy\.toml|CONTRIBUTING(?:-[A-Z]+)?\.md|crates|docs|LICENSE|NOTICE|package(?:-lock)?\.json|packages|README(?:\.zh-CN)?\.md|registry|schemas|SECURITY\.md|tests|THIRD_PARTY_NOTICES\.md|tools|tsconfig\.json)$/
const EXTENSION_ASSET_PATH = /^packages\/design-knowledge\/extensions\/[a-z][a-z0-9-]{1,63}\/(?:LICENSE\.txt|NOTICE\.md|manifest\.json|UPSTREAM-NOTICE\.txt)$/

export function fail(message) {
  throw new Error(message)
}

export function assertKeys(value, required, label, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label + ': expected an object')
  const allowed = new Set([...required, ...optional])
  for (const key of required) if (!Object.hasOwn(value, key)) fail(label + ': missing field ' + key)
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail(label + ': unexpected field ' + key)
  return value
}

export function assertLine(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length >= 1500) fail(label + ': expected non-empty text')
  if (UNSAFE_LINE.test(value) || LOCAL_PATH.test(value)) fail(label + ': unexpected executable content, link or local path')
  return value
}

export function assertTranslated(value, label) {
  assertKeys(value, ['zh', 'en'], label)
  assertLine(value.zh, label + '.zh')
  assertLine(value.en, label + '.en')
  if (!/\p{Script=Han}/u.test(value.zh) || !/[a-z]/i.test(value.en)) fail(label + ': expected Chinese and English text')
  return value
}

export function assertId(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{1,63}$/.test(value)) {
    fail('Invalid --id: expected 2-64 lowercase letters, digits or hyphens')
  }
  return value
}

export function assertRepo(value) {
  const valid = typeof value === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)
  if (!valid || value.split('/').some(part => part === '.' || part === '..')) {
    fail('Invalid --repo: expected owner/repo')
  }
  return value
}

export function assertRef(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) {
    fail('Invalid --ref: expected a 40-character lowercase hexadecimal revision')
  }
  return value
}

export function assertLicense(value) {
  if (!LICENSES.includes(value)) fail('Invalid --license: expected one of ' + LICENSES.join(', '))
  return value
}

export function assertName(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) fail(label + ' is required')
  return assertLine(value.trim(), label)
}

export function assertPath(value, label) {
  const safe = typeof value === 'string' && RELATIVE_PATH.test(value) &&
    !value.split('/').some(part => part.startsWith('.') || part.endsWith('.'))
  if (!safe) fail(label + ': unsafe relative path')
  return value
}

export function assertPublicPath(value, options = {}) {
  const safe = typeof value === 'string' && PUBLIC_PATH.test(value) &&
    !value.startsWith('/') && !value.includes('\\')
  if (!safe) fail('Invalid inventory path: ' + String(value))
  const parts = value.split('/')
  if (parts.some(part => !part || part === '.' || part === '..')) fail('Invalid inventory path: ' + String(value))
  if (!options.existing) {
    if (!EXTENSION_ASSET_PATH.test(value)) fail('Invalid inventory path: expected a public extension asset: ' + value)
    return value
  }
  if (!PUBLIC_ROOTS.test(parts[0])) fail('Invalid inventory path: outside public manifest roots: ' + value)
  for (const part of parts) {
    if (part.startsWith('.') && !PUBLIC_DOT_ALLOWED.has(part)) fail('Invalid inventory path: hidden segment ' + part)
    if (RESTRICTED_SEGMENTS.test(part)) fail('Invalid inventory path: restricted segment ' + part)
  }
  return value
}

export function assertSafeContent(text, label, options = {}) {
  if (typeof text !== 'string' || text.trim().length === 0) fail(label + ': expected non-empty text')
  if (CONTROL.test(text)) fail(label + ': control characters are not allowed')
  if (SCRIPT.test(text)) fail(label + ': executable markup is not allowed')
  if (UNSAFE_SCHEME.test(text)) fail(label + ': unsafe URL scheme is not allowed')
  if (LOCAL_PATH.test(text)) fail(label + ': local absolute path is not allowed')
  if (/private\.invalid/i.test(text)) fail(label + ': private marker is not allowed')
  if (options.allowedUrls) assertAllowedUrls(text, label, options.allowedUrls)
  return text
}

function assertAllowedUrls(text, label, allowed) {
  const urls = [...text.matchAll(/https?:\/\/[^\s<>)\]"'`]+/g)].map(match => match[0].replace(/[.,;:]+$/, ''))
  for (const url of urls) if (!allowed(url)) fail(label + ': unapproved URL ' + url)
}

export function catalogScenarios() {
  const file = new URL('../../packages/design-knowledge/catalog.json', import.meta.url)
  const catalog = JSON.parse(readFileSync(file, 'utf8'))
  const scenarios = catalog.entries.filter(entry => entry.kind === 'scenario').map(entry => entry.id)
  if (!scenarios.length) fail('Design catalog contains no scenarios')
  return new Set(scenarios)
}

export function manifestTemplate(input, scenario) {
  const url = 'https://github.com/' + input.repo
  return {
    schemaVersion: 1,
    source: {
      id: input.id, name: input.name, url, version: input.ref.slice(0, 12), ref: input.ref,
      license: input.license,
      coverage: {
        zh: '待补充：概述上游来源的主题、覆盖范围与筛选边界。',
        en: 'To be completed: summarize the upstream topics, coverage and selection boundaries.',
      },
    },
    author: input.author,
    licensePath: 'LICENSE',
    files: [{ path: 'README.md', sha256: '0'.repeat(64) }],
    entries: [templateEntry(input, url, scenario)],
  }
}

function templateEntry(input, url, scenario) {
  return {
    id: input.id + '-template', sourceId: input.id, kind: 'workflow', topicId: 'workflow',
    sourceCategory: 'Template',
    sourceCategoryLabel: { zh: '模板', en: 'Template' },
    sourceKey: 'README.md#L1-L1',
    url: url + '/blob/' + input.ref + '/README.md#L1-L1',
    title: { zh: '待补充条目', en: 'Template entry to replace' },
    when: { zh: '待补充适用场景。', en: 'Describe when this guidance applies.' },
    recommendation: { zh: '待补充建议内容。', en: 'Summarize the recommended practice.' },
    counterexample: { zh: '待补充反例。', en: 'Describe the failure mode to avoid.' },
    tags: ['template'], appliesTo: [scenario],
  }
}

export function noticeTemplate(input) {
  const url = 'https://github.com/' + input.repo
  return [
    '# ' + input.name,
    '',
    '- Source name: ' + input.name,
    '- Repository: ' + url,
    '- Author: ' + input.author,
    '- License: ' + input.license,
    '- Pinned revision: ' + input.ref,
    '',
    'Curated selection prepared offline from the upstream repository at the pinned',
    'revision above. Summaries and translations are editorial notes; no executable',
    'upstream code or media is included. Attribution details must be reviewed',
    'before publication.',
    '',
  ].join('\n')
}

export function licenseTemplate(input) {
  return [
    PLACEHOLDER_MARKER,
    '',
    'Replace this file with the complete, unmodified upstream license text for',
    input.license + ' from https://github.com/' + input.repo + ' at revision ' + input.ref + '.',
    'The scaffold check rejects this placeholder until the original license is in place.',
    '',
  ].join('\n')
}
