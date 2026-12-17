// URL allowlist, input validation and report sanitization for the upstream monitor.
const ALLOWED_HOSTS = new Set(['api.github.com', 'registry.npmjs.org'])
const REPO_PART = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]{0,99}\/)?[a-z0-9][a-z0-9._-]{0,99}$/
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/
const SPDX_EXPRESSION = /^[A-Za-z0-9][A-Za-z0-9.+-]*(?:\s+(?:AND|OR|WITH)\s+[A-Za-z0-9][A-Za-z0-9.+-]*)*$/i

const SECRET_PATTERNS = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}\b/g, '[redacted-token]'],
  [/\bgithub_pat_[A-Za-z0-9_]{8,}\b/g, '[redacted-token]'],
  [/\b(?:process\.env\.)?[A-Z][A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)[A-Z0-9_]*\s*[=:]\s*[^\s,;]+/g, '[redacted-env]'],
  [/\bprocess\.env\.[A-Za-z_][A-Za-z0-9_]*\b/g, '[redacted-env]'],
  [/\$\{\{[^}]*\}\}|\$\{?[A-Z][A-Z0-9_]*\}?/g, '[redacted-env]'],
  [/\b[A-Z][A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)[A-Z0-9_]*\b/g, '[redacted-env]'],
  [/\b(?:token|secret|password|authorization)\s*[=:]\s*[^\s,;]+/gi, '[redacted-secret]'],
  [/(https?:\/\/)[^/\s:@]+:[^/\s@]*@/gi, '$1[redacted]@'],
  [/\b[A-Za-z]:[\\/][^\s"'`<>|)\]]*/g, '<local-path>'],
  [/(^|[\s("'`])\\\\[^\s"'`<>|)\]]*/g, '$1<local-path>'],
  [/(^|[\s("'`])\/(?:Users|home|root|tmp|var|mnt|opt)\/[^\s"'`<>|)\]]*/g, '$1<local-path>'],
]

function bareHost(host) {
  return String(host).toLowerCase().replace(/^\[|\]$/g, '')
}

export function isPrivateHost(host) {
  const value = bareHost(host)
  if (value === 'localhost' || value.endsWith('.localhost') || value.endsWith('.local') || value.endsWith('.internal')) return true
  if (value.includes(':')) return /^(?:::1|::|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:|::ffff:)/.test(value)
  const parts = value.split('.')
  if (parts.length !== 4 || !parts.every(part => /^\d{1,3}$/.test(part))) return false
  const octets = parts.map(Number)
  if (octets.some(part => part > 255)) return true
  const [first, second] = octets
  return first === 0 || first === 10 || first === 127 || (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127)
}

function decodePath(path) {
  let text = path
  for (let index = 0; index < 2; index += 1) {
    try {
      text = decodeURIComponent(text)
    } catch {
      throw new Error('Malformed URL path encoding')
    }
  }
  return text
}

function assertSafeUrlPath(raw, url) {
  if (/[\\\s\x00-\x1f]/.test(raw) || /%2e|%5c|%00/i.test(raw)) throw new Error('Unsafe URL path')
  const decoded = decodePath(url.pathname)
  const segments = decoded.split('/')
  const dotSegment = segments.includes('.') || segments.includes('..') || decoded.includes('\\')
  if (dotSegment || /(?:^|\/)\.{1,2}(?:\/|$)/.test(raw)) throw new Error('URL path traversal is not allowed')
}

function assertUrlShape(raw, url) {
  if (url.protocol !== 'https:') throw new Error('Only HTTPS URLs are allowed')
  if (url.username || url.password) throw new Error('URL credentials are not allowed')
  if (url.port) throw new Error('Custom URL ports are not allowed')
  const host = url.hostname.toLowerCase()
  if (isPrivateHost(host)) throw new Error('Private or loopback URL host is not allowed')
  if (!ALLOWED_HOSTS.has(host)) throw new Error('URL host is not allowlisted')
  if (url.search || url.hash) throw new Error('URL query or fragment is not allowed')
  assertSafeUrlPath(raw, url)
}

export function assertAllowedUrl(input) {
  let url
  try {
    url = new URL(String(input))
  } catch {
    throw new Error('Invalid URL')
  }
  assertUrlShape(String(input), url)
  return url.href
}

export function validateRepo(repo) {
  const text = typeof repo === 'string' ? repo : ''
  const parts = text.split('/')
  if (parts.length !== 2 || parts.some(part => !REPO_PART.test(part))) {
    throw new Error('Invalid GitHub repository name')
  }
  return { owner: parts[0], name: parts[1] }
}

export function validatePackageName(packageName) {
  const text = typeof packageName === 'string' ? packageName : ''
  const segments = text.split('/')
  const unsafe = !PACKAGE_NAME.test(text) || text.includes('..') ||
    segments.some(part => part === '.' || part === '..' || part.startsWith('.') || part.endsWith('.'))
  if (unsafe) throw new Error('Invalid npm package name')
  return text
}

export function validateBranch(branch) {
  const text = typeof branch === 'string' ? branch : ''
  const unsafe = !BRANCH_NAME.test(text) || text.includes('..') || text.includes('//') ||
    text.endsWith('/') || text.endsWith('.')
  if (unsafe) throw new Error('Invalid branch name')
  return text
}

export function githubRepoUrl(repo) {
  const { owner, name } = validateRepo(repo)
  return assertAllowedUrl('https://api.github.com/repos/' + owner + '/' + name)
}

export function githubCommitUrl(repo, branch) {
  const { owner, name } = validateRepo(repo)
  const safeBranch = validateBranch(branch)
  return assertAllowedUrl('https://api.github.com/repos/' + owner + '/' + name + '/commits/' + encodeURIComponent(safeBranch))
}

export function npmLatestUrl(packageName) {
  const safeName = validatePackageName(packageName)
  return assertAllowedUrl('https://registry.npmjs.org/' + encodeURIComponent(safeName) + '/latest')
}

export function normalizeLicense(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 120 || /[\x00-\x1f]/.test(text)) return null
  if (/^(?:noassertion|unknown|none|other)$/i.test(text)) return null
  return SPDX_EXPRESSION.test(text) ? text.toLowerCase() : null
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function replaceSecret(text, secret) {
  if (typeof secret !== 'string' || secret.length < 4) return text
  return text.replace(new RegExp(escapeRegExp(secret), 'gi'), '[redacted]')
}

function applyPatterns(input, secrets = []) {
  let text = input instanceof Error ? input.message : String(input ?? '')
  for (const secret of secrets) text = replaceSecret(text, secret)
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement)
  return text
}

export function sanitizeText(value, secrets = []) {
  const text = applyPatterns(value, secrets).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return text.slice(0, 400)
}

export function sanitizeDocument(text, secrets = []) {
  return applyPatterns(String(text ?? ''), secrets)
}
