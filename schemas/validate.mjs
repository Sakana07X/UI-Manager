// Cross-file and graph checks complement JSON Schema, without network or writes.
function requireThat(ok, code, at) {
  if (!ok) throw Object.assign(new Error(code + ': ' + at), { code })
}
const isText = x => typeof x === 'string' && x.trim().length > 0
const isPath = x => isText(x) && !/[\\:\0]/.test(x) && !x.split('/').some(k => ['', '.', '..'].includes(k))
const unique = (items, key, code) => {
  const ids = new Map()
  for (const item of items) {
    const k = key(item)
    requireThat(k != null && k !== '' && !ids.has(k), code, String(k))
    ids.set(k, item)
  }
  return ids
}
const restricted = 'skills/scrolltide-ai-studio/library'
const allowedPath = path => isPath(path) && !('/' + path.toLowerCase() + '/').includes('/' + restricted + '/')

export function validateSources(catalog, lock = {schemaVersion: 1, entries: []}) {
  requireThat(catalog?.schemaVersion === 1 && Array.isArray(catalog.sources) && catalog.sources.length, 'SOURCE_SCHEMA', 'sources')
  requireThat(lock?.schemaVersion === 1 && Array.isArray(lock.entries), 'SYNC_LOCK', 'entries')
  const sources = unique(catalog.sources, s => s.id, 'DUPLICATE_SOURCE_ID')
  unique(catalog.sources, s => s.number, 'DUPLICATE_SOURCE_NUMBER')
  const records = unique(lock.entries, e => e.sourceId + ':' + e.path, 'DUPLICATE_SOURCE_LOCK')
  for (const s of catalog.sources) {
    requireThat(Number.isInteger(s.number) && s.number > 0 && isText(s.id) && isText(s.name) &&
      /^https:\/\/\S+$/.test(s.url) && ['L1','L2','L1/L2','L3','L4'].includes(s.level), 'SOURCE_SCHEMA', s.id)
    if (['L3','L4'].includes(s.level)) {
      requireThat(s.adapter === 'none' && s.fetch === false && s.verification === 'excluded' &&
        !s.targetPack && !s.allowPaths?.length, 'RESTRICTED_SOURCE', s.id)
    }
    if (s.level === 'L1/L2') {
      requireThat(Array.isArray(s.subsets) && ['L1','L2'].every(l => s.subsets.some(a =>
        a.level === l && isText(a.use) && Array.isArray(a.allowPaths))), 'MIXED_POLICY', s.id)
    }
    if (s.id === 'scrolltide-skill') requireThat(s.level === 'L2' &&
      s.excludePaths?.includes(restricted + '/**'), 'MISSING_EXCLUSION', s.id)
    for (const path of [...(s.allowPaths ?? []), ...(s.subsets ?? []).flatMap(x => x.allowPaths ?? [])]) {
      requireThat(allowedPath(path), 'RESTRICTED_PATH', path)
    }
    if (s.fetch || s.verification === 'verified') {
      requireThat(s.verification === 'verified' && s.adapter !== 'none' && s.targetPack &&
        (s.adapter !== 'npm-pkg' || s.package) &&
        lock.entries.some(e => e.sourceId === s.id && e.status === 'verified'), 'UNVERIFIED_SOURCE', s.id)
    }
  }
  for (const e of records.values()) {
    const source = sources.get(e.sourceId)
    requireThat(source && !['L3','L4'].includes(source.level), 'UNAPPROVED_LOCK', e.sourceId)
    requireThat(allowedPath(e.path) && allowedPath(e.licensePath), 'RESTRICTED_PATH', e.path)
    requireThat(isText(e.license) && isText(e.upstreamRef) && /^[a-f0-9]{64}$/.test(e.sha256) &&
      /^[a-f0-9]{64}$/.test(e.licenseSha256) && isText(e.verifiedAt) &&
      ['verified','frozen'].includes(e.status), 'MISSING_LOCK_EVIDENCE', e.sourceId)
    if (source.adapter === 'npm-pkg') {
      requireThat(source.package === e.package && isText(e.package) && isText(e.version) &&
        e.upstreamRef === e.package + '@' + e.version &&
        /^https:\/\/registry\.npmjs\.org\//.test(e.licenseUrl) &&
        /^sha512-[A-Za-z0-9+/]{86}==$/.test(e.licenseIntegrity) &&
        /^sha512-[A-Za-z0-9+/]{86}==$/.test(e.integrity) &&
        /^[a-f0-9]{64}$/.test(e.tarballSha256), 'NPM_LOCK', e.sourceId)
    }
    if (source.id === 'scrolltide-skill') requireThat(source.allowPaths?.includes(e.path), 'UNAPPROVED_PATH', e.path)
  }
  return catalog
}

export function validateAsset(asset) {
  requireThat(asset?.schemaVersion === 1 && isText(asset?.id) && isText(asset.kind) &&
    isText(asset.pack) && isText(asset.version), 'ASSET_SCHEMA', asset?.id)
  for (const k of ['title','summary']) {
    requireThat(isText(asset[k]?.zh) && isText(asset[k]?.en), 'MISSING_TRANSLATION', asset.id + '/' + k)
  }
  requireThat(Array.isArray(asset.targets) && asset.targets.length && asset.targets.every(x => ['vue3','html'].includes(x)),
    'MISSING_TARGET', asset.id)
  requireThat(Array.isArray(asset.dependencies) && isText(asset.fallback), 'MISSING_FALLBACK_OR_DEPENDENCIES', asset.id)
  requireThat(Array.isArray(asset.provenance) && asset.provenance.length, 'MISSING_ATTRIBUTION', asset.id)
  for (const p of asset.provenance) {
    requireThat(isText(p.author) && isText(p.sourceId) && Array.isArray(p.modifications) &&
      (p.sourceId === 'original' || [p.sourceUrl,p.license,p.upstreamRef].every(isText)), 'MISSING_ATTRIBUTION', asset.id)
  }
  return asset
}

export function validateAssets(assets) {
  const byId = unique(assets.map(validateAsset), a => a.pack + ':' + a.id, 'DUPLICATE_ASSET_ID')
  for (const a of assets) for (const dep of a.dependencies) {
    const reference = dep.includes(':') ? dep : a.pack + ':' + dep
    requireThat(byId.has(reference), 'INVALID_ASSET_REFERENCE', a.id + ' -> ' + dep)
  }
  return assets
}

function grid(value) {
  requireThat(typeof value === 'string' && /^(?:[1-9]|1[0-2])(?:\+(?:[1-9]|1[0-2]))*$/.test(value), 'BAD_GRID', value)
  const spans = value.split('+').map(Number)
  requireThat(spans.reduce((a,b) => a + b, 0) === 12, 'BAD_GRID', value)
  return spans
}
const blockedFolder = /^(?:node_modules|vendor|dist|build|target|out|coverage|__pycache__|__tests__|cache|tmp|temp|secrets?|private|credentials|keys|certs|backups?|logs|profiles|storage|artifacts|data-cache|ui-gen)$/i
const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
function sourceFolder(name) {
  return !name.startsWith('.') && !name.startsWith('$') && !name.endsWith('.') &&
    !device.test(name) && !blockedFolder.test(name)
}
function vueView(view) {
  if (typeof view !== 'string' || !/^(?:src\/(?!ui-gen\/)(?!.*\.\.)(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*|(?:app\/)?(?:[Aa]pp|pages\/(?:[A-Za-z0-9_-]+\/){0,4}[A-Za-z0-9_-]+))\.vue$/.test(view)) return false
  const parts = view.split('/')
  return !device.test(parts.pop()) && parts.every(part =>
    sourceFolder(part) && (parts[0] === 'src' || part.toLowerCase() !== 'components'))
}

export function validateProject(p) {
  requireThat(p?.schemaVersion === 1 && ['vue3','html'].includes(p.target) &&
    Array.isArray(p.pages) && p.pages.length, 'PROJECT_SCHEMA', 'pages')
  const pages = unique(p.pages, x => x.id, 'DUPLICATE_PAGE')
  const routes = unique(p.pages, x => x.route, 'DUPLICATE_ROUTE')
  for (const item of p.appShell?.navigation ?? []) requireThat(routes.has(item.route), 'ORPHAN_ROUTE', item.route)
  for (const pair of p.routeTransitions?.overrides ?? []) {
    requireThat(pages.has(pair.from) && pages.has(pair.to), 'ORPHAN_ROUTE', pair.from + ' -> ' + pair.to)
  }
  for (const page of p.pages) {
    requireThat(isPath(page.view) && (p.target !== 'vue3' || (vueView(page.view) && (page.bindingPending === undefined || typeof page.bindingPending === 'boolean'))), 'INVALID_VIEW_PATH', page.id)
    const seen = new Set([page.id])
    let parent = page.parentPageId
    while (parent != null) {
      requireThat(pages.has(parent), 'ORPHAN_PARENT', parent)
      requireThat(!seen.has(parent), 'PARENT_CYCLE', parent)
      seen.add(parent)
      parent = pages.get(parent).parentPageId
    }
    const overlays = unique(page.overlays ?? [], o => o.id, 'DUPLICATE_OVERLAY')
    const slots = new Set()
    for (const rows of Object.values(page.regions ?? {})) for (const row of rows) {
      const spans = grid(row.grid)
      if (row.tabletGrid !== undefined) grid(row.tabletGrid)
      if (row.mobileGrid !== undefined) grid(row.mobileGrid)
      requireThat(row.blocks?.length === spans.length && row.blocks.every((b,i) => b.span === spans[i]), 'SPAN_MISMATCH', row.grid)
      for (const b of row.blocks) {
        if (b.icon !== undefined) requireThat(typeof b.icon==='string' &&
          /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]{0,95}$/.test(b.icon) &&
          (b.icon.startsWith(p.icons?.pack+':') || b.icon.startsWith('custom:')),
          'INVALID_BLOCK_ICON', b.id)
        requireThat(isText(b.id) && !slots.has(b.id), 'DUPLICATE_BLOCK', page.id + '/' + b.id)
        slots.add(b.id)
        for (const action of b.interactions ?? []) {
          const target = action.target
          if (target?.startsWith('overlay:')) requireThat(overlays.has(target.slice(8)), 'ORPHAN_OVERLAY', target)
          if (target?.startsWith('route:')) requireThat(pages.has(target.slice(6)), 'ORPHAN_ROUTE', target)
        }
      }
    }
    requireThat(slots.size > 0, 'EMPTY_PAGE', page.id)
  }
  return p
}
