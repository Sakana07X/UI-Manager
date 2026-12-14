import {validateAsset,validateProject} from '../../schemas/validate.mjs'
import schema from '../../schemas/asset.schema.json' with {type:'json'}
import {bytes, clean, decode, hash, isSlug, relativeFile, requireThat, spdx} from './io.mjs'
import {sanitizeSVG} from './svg.mjs'
import {palette,slots} from './tokens.mjs'

// Evaluate the subset actually used by asset.schema.json, in addition to the
// graph validator. The source schema is shared with the compiler and CI.
function matches(value, rule) {
  if (rule.$ref) return matches(value,schema.$defs[rule.$ref.split('/').at(-1)])
  if (rule.type && rule.type !== (value===null ? 'null' : Array.isArray(value) ? 'array' : typeof value)) return false
  if ('const' in rule && value !== rule.const) return false
  if (rule.enum && !rule.enum.includes(value)) return false
  if (rule.minLength && value.length < rule.minLength) return false
  if (rule.pattern && !new RegExp(rule.pattern).test(value)) return false
  if (rule.minItems && value.length < rule.minItems) return false
  if (rule.uniqueItems && new Set(value).size !== value.length) return false
  if (rule.items && !value.every(x=>matches(x,rule.items))) return false
  if (rule.required && !rule.required.every(k=>Object.hasOwn(value,k))) return false
  if (rule.properties && Object.entries(rule.properties).some(([k,r])=>Object.hasOwn(value,k) && !matches(value[k],r))) return false
  if (rule.allOf && !rule.allOf.every(r=>matches(value,r))) return false
  if (rule.anyOf && !rule.anyOf.some(r=>matches(value,r))) return false
  if (rule.if) return matches(value,matches(value,rule.if) ? rule.then ?? {} : rule.else ?? {})
  return true
}

export function assertEnvelope(v) {
  requireThat(v && matches(v,schema) && isSlug(v.id), 'ASSET_SCHEMA')
  return validateAsset(v)
}

export function envelope(id, kind, pack, provenance) {
  return {schemaVersion:1,id,kind,pack,version:'0.1.0',title:{zh:id,en:id},
    summary:{zh:'导入候选：'+id,en:'Imported candidate: '+id},tags:[kind,id].filter((v,i,a)=>a.indexOf(v)===i),
    targets:['vue3','html'],dependencies:[],fallback:'static',provenance:[provenance]}
}

const dirs = {transition:'transitions',recipe:'recipes',palette:'palettes',decision:'decisions',token:'tokens'}
function privateAsset(asset, rights) {
  assertEnvelope(asset)
  requireThat(Object.hasOwn(dirs,asset.kind), 'UNSUPPORTED_PRIVATE_KIND')
  for (const p of asset.provenance) {
    requireThat(p.sourceId === 'original' && !p.sourceUrl &&
      (!p.license || spdx.has(p.license)), 'UNVERIFIED_PROVENANCE')
  }
  if (asset.kind==='recipe') {
    requireThat(Array.isArray(asset.pages) && asset.pages.length && asset.appShell, 'INVALID_RECIPE')
    for (const page of asset.pages) {
      requireThat(isSlug(page.id) && typeof page.route==='string' && page.route.startsWith('/') && page.regions?.main?.length,'INVALID_RECIPE')
      if (page.view) requireThat(relativeFile(page.view).startsWith('src/'), 'INVALID_VIEW')
    }
    const pages=asset.pages.map(page=>({...page,view:page.view??('src/views/'+page.id+'.vue')}))
    validateProject({schemaVersion:1,target:'vue3',pages,appShell:asset.appShell,icons:asset.icons})
  } else if (asset.kind==='transition') {
    for (const motion of [asset.enter,asset.leave,...(asset.backward?[asset.backward.enter,asset.backward.leave]:[])]) {
      requireThat([motion?.xPx,motion?.yPx].every(n=>Number.isFinite(n)&&Math.abs(n)<=1000) &&
        [motion?.fromOpacity,motion?.toOpacity].every(n=>Number.isFinite(n)&&n>=0&&n<=1),'INVALID_TRANSITION')
      requireThat(Number.isFinite(motion?.durationMs) && motion.durationMs >= 0 && motion.durationMs <= 10000, 'INVALID_TRANSITION')
    }
    requireThat(asset.reduced?.durationMs === 0, 'MISSING_REDUCED_MOTION')
  } else if (asset.kind==='palette') {
    for (const mode of ['light','dark']) {
      const colors = Object.values(asset.modes?.[mode] ?? {})
      requireThat(colors.length===22 && slots.every(key=>Object.hasOwn(asset.modes[mode],key)) && colors.every(v=>/^#[a-f0-9]{6}$/i.test(v)), 'INVALID_PALETTE')
    }
  }
  requireThat(!/<(?:script|iframe|object|embed)\b|javascript:|data:text\/html|(?:\.\.\/|skills\/scrolltide-ai-studio\/library)/i.test(JSON.stringify(asset)), 'UNSAFE_CONTENT')
  return {...asset,pack:'private',private:true,rights}
}

function packFiles(doc, rights) {
  requireThat(doc.schemaVersion===1 && isSlug(doc.id) && Array.isArray(doc.files) &&
    doc.files.length>0 && doc.files.length<=80, 'INVALID_PACK')
  const ids = new Set(), entries=[]
  for (const row of doc.files) {
    const path=relativeFile(row.path)
    requireThat(typeof row.content==='string' && hash(row.content)===row.sha256,'PACK_INTEGRITY')
    const asset=privateAsset(JSON.parse(row.content),rights)
    requireThat(path===fileName(asset) && !ids.has(asset.id),'PACK_CONFLICT')
    ids.add(asset.id)
    entries.push({path,asset})
  }
  for (const {asset} of entries) for (const dep of asset.dependencies) {
    requireThat(ids.has(dep) || /^core:[a-z][a-z0-9-]*$/.test(dep), 'PACK_DEPENDENCY')
  }
  return {id:doc.id,kind:'pack',folder:'imports/'+doc.id,entries}
}
const fileName = a => dirs[a.kind] + '/' + a.id + '.' + a.kind + '.json'

export function convertPrivate(source, metadata) {
  const {name,ext,license,author,scope} = metadata
  const text = decode(source).trim()
  requireThat(text && !text.includes('\0'), 'EMPTY_INPUT')
  const rights={license,author,sourceSha256:hash(source),scope}
  requireThat(clean(author), 'AUTHOR_REQUIRED')
  if (metadata.notice!==undefined) requireThat(typeof metadata.notice==='string' && Buffer.byteLength(metadata.notice)<=65536,'INVALID_INPUT')
  if (license==='MIT') {
    const note=metadata.notice
    requireThat(typeof note==='string' && note.includes(author) && /permission is hereby granted/i.test(note) &&
      /without warranty|provided .*as is/i.test(note) && /copyright/i.test(note), 'MIT_NOTICE_REQUIRED')
    rights.notice=note
    if (metadata.url) rights.sourceUrl=metadata.url
  } else requireThat(license==='owned' && !metadata.url,'EXPLICIT_OWNERSHIP_REQUIRED')
  const provenance={sourceId:'original',author,sourceUrl:null,license:null,upstreamRef:null,modifications:['Private import; normalized locally.']}
  if (ext==='svg') {
    requireThat(scope==='project', 'CUSTOM_ICON_PROJECT_ONLY')
    const svg=sanitizeSVG(text)
    const note=JSON.stringify(rights).replaceAll('-', '\\u002d').replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
    return {kind:'icon',id:'custom:'+name,entries:[{path:'icons/'+name+'.svg',xml:'<!-- '+note+' -->\n'+svg+'\n'}]}
  }
  let data
  if (ext==='json') data=JSON.parse(text)
  if(metadata.original) {
    requireThat(metadata.original.sha256===hash(source) && scope==='project' && data?.id===name &&
      data?.rights?.scope==='user' && data.rights.author===author && data.rights.license===license,
      'UNVERIFIED_PROVENANCE')
    rights.sourceSha256=data.rights.sourceSha256
    rights.copiedFromSha256=metadata.original.sha256
    if (data.rights.materialSha256) rights.materialSha256=data.rights.materialSha256
    if (data.rights.sourceUrl) rights.sourceUrl=data.rights.sourceUrl
  } else if(metadata.materialSha256) {
    // Returned data cannot choose a different owner, name, scope or trust tier.
    requireThat(data?.id===name && data.pack==='private' && ['recipe','transition','palette','decision'].includes(data.kind)
      && Array.isArray(data.dependencies) && !data.dependencies.length,'INVALID_CANDIDATE')
    const p=data.provenance?.[0]
    requireThat(data.provenance?.length===1 && p?.author===author && p.sourceId==='original' &&
      p.license===(license==='owned'?null:license) && p.upstreamRef===null && p.sourceUrl===null,'UNVERIFIED_PROVENANCE')
    requireThat(!/<|>|(?:https?|file|data|javascript):|"(?:script|code|html|src|template|url|entry|handler|__proto__|prototype|constructor|on\w+)"\s*:/i.test(JSON.stringify(data)),'INVALID_CANDIDATE')
    rights.materialSha256=metadata.materialSha256
  } else if (data?.kind) requireThat(license==='owned', 'EXPLICIT_OWNERSHIP_REQUIRED')
  if (data?.kind==='pack') return packFiles(data,rights)
  if (!data?.kind && !['css','hex','json'].includes(ext) && !/^#[a-f0-9]{3,8}$/i.test(text)) {
    const material=text.replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
      .replace(/<[^>]*>/g,' ').replace(/[\u0000-\u001f]+/g,' ').replace(/\s+/g,' ').trim()
    requireThat(material, 'NO_TEXT')
    return {kind:'material',id:name,material,entries:[]}
  }
  if (!data?.kind) {
    requireThat(!data || (!Array.isArray(data) && typeof data==='object' && !data.schemaVersion), 'INVALID_TOKEN_FEED')
    const theme=palette(data ?? text)
    data={...envelope(name,'palette','private',provenance),...theme,achromatic:false}
  }
  const asset = privateAsset(data,rights)
  return {kind:asset.kind,id:asset.id,entries:[{path:fileName(asset),asset}]}
}

export const entryBytes = entry => entry.asset ? bytes(entry.asset) : Buffer.from(entry.xml)
