import {parse} from '@vue/compiler-dom'
import postcss from 'postcss'
import {assertEnvelope, envelope} from './convert.mjs'
import {decode, requireThat} from './io.mjs'
import {palette} from './tokens.mjs'

const utilities = new Map(Object.entries({
  flex:'display:flex',grid:'display:grid','items-center':'align-items:center','justify-center':'justify-content:center',
  'p-4':'padding:var(--space-4,1rem)','gap-2':'gap:var(--space-2,.5rem)',
  'rounded-lg':'border-radius:var(--radius-lg,.5rem)','text-white':'color:var(--text-inverse)',
  'font-medium':'font-weight:500','w-full':'width:100%'
}))
const vocabulary = [
  ['focus',/focus|焦点/i,'Provide a visible keyboard focus indicator.','保留可见键盘焦点。'],
  ['contrast',/contrast|对比/i,'Check text and surface contrast.','检查文字与背景对比度。'],
  ['motion',/motion|animation|动效/i,'Offer a reduced-motion path.','提供减弱动效路径。'],
  ['navigation',/navigation|导航/i,'Expose the current navigation destination.','标明当前导航位置。']
]

// Rule-only sources yield a bounded topic selection, not upstream text,
// executable instructions, prompt fragments or an unreviewed policy.
function abstractRules(source) {
  const topics=vocabulary.filter(([,pattern])=>pattern.test(source))
  requireThat(topics.length,'MANUAL_ABSTRACTION_REQUIRED')
  return {recommendation:{en:topics.map(t=>t[2]).join(' '),zh:topics.map(t=>t[3]).join('')},
    counterexample:{en:'Do not treat automatic classification as approval.',zh:'不要把自动分类视为审核通过。'},
    topics:topics.map(t=>t[0])}
}

function component(source,path) {
  const declarations=[],unsupported=new Set()
  let tag='section'
  const collect=css=>{
    postcss.parse(css,{from:undefined}).walkDecls(d=>{
      if (['color','background-color','border-color'].includes(d.prop) && /^#[a-f0-9]{3,8}$/i.test(d.value)) {
        const token={'color':'text-primary','background-color':'bg-surface','border-color':'border-default'}[d.prop]
        declarations.push(d.prop+':var(--'+token+')')
      } else if (/^(padding|gap|border-radius|margin)$/.test(d.prop) && /^\d{1,3}px$/.test(d.value)) {
        declarations.push(d.prop+':var(--space-'+Math.round(parseInt(d.value,10)/4)+','+d.value+')')
      } else if (d.prop==='display' && ['inline-flex','flex','grid','block'].includes(d.value)) {
        declarations.push('display:'+d.value)
      } else unsupported.add(d.prop)
    })
  }
  if (path.endsWith('.css')) collect(source)
  else {
    const root=parse(source,{comments:false})
    const element=root.children.find(c=>c.type===1 && ['article','aside','header','section','div','button'].includes(c.tag))
    requireThat(element,'UNSUPPORTED_MARKUP')
    tag=element.tag
    for (const prop of element.props) {
      if (prop.type!==6 || !prop.value) {unsupported.add('binding');continue}
      if (prop.name==='style') collect('.item{'+prop.value.content+'}')
      else if (prop.name==='class') for (const cls of prop.value.content.split(/\s+/).filter(Boolean)) {
        if (utilities.has(cls)) declarations.push(utilities.get(cls))
        else unsupported.add(cls)
      } else unsupported.add(prop.name)
    }
    for (const n of root.children) if (n.tag==='style') collect(n.children.map(c=>c.content).join(''))
  }
  requireThat(declarations.length,'NO_SAFE_DECLARATIONS')
  const sfc=[
    '<script setup lang="ts">','defineProps<{ label: string }>()','</script>',
    '<template>','  <'+tag+' class="item"'+(tag==='button'?' type="button"':'')+' :aria-label="label"><slot /></'+tag+'>','</template>',
    '<style scoped>','.item { '+[...new Set(declarations)].join('; ')+'; }',
    '@media (prefers-reduced-motion: reduce) { .item { transition:none; animation:none } }','</style>',''
  ].join('\n')
  return {sfc,unsupported:[...unsupported].sort(),props:['label'],slots:['default'],element:tag}
}

export function candidate(source, record, level, data, existing) {
  const text=decode(data)
  const id=source.id+'-'+record.sha256.slice(0,12)
  const provenance={sourceId:source.id,license:record.license,author:record.author,
    sourceUrl:source.url,upstreamRef:record.upstreamRef,path:record.path,licensePath:record.licensePath,
    modifications:['One-way conversion; reviewed input only.']}
  if (source.licenseUrl) provenance.licenseUrl=source.licenseUrl
  const build=kind=>envelope(id,kind,'pack-'+source.id,provenance)
  let asset,generated
  if (level==='L2'||source.adapter==='skill-doc') {
    asset={...build('decision'),...abstractRules(text)}
    provenance.modifications=['Topic classification only; no upstream excerpts.']
  } else if (source.adapter==='token-feed') {
    asset={...build('palette'),...palette(record.path.endsWith('.json')?JSON.parse(text):text.trim())}
  } else if (source.adapter==='npm-pkg' && source.package.startsWith('@iconify-json/')) {
    const {prefix,icons}=JSON.parse(text)
    requireThat(typeof prefix==='string' && icons && typeof icons==='object','INVALID_ICON_PACKAGE')
    // Index names only. Paths and individual upstream notices are approved
    // separately before a glyph may enter a public build.
    const names=Object.keys(icons).filter(name=>/^[a-z0-9-]+$/.test(name)).sort()
    asset={...build('icon'),prefix,icons:Object.fromEntries(names.map(name=>[name,{alias:prefix+':'+name}]))}
    provenance.modifications=['Indexed package names only; no glyph content included.']
  } else {
    requireThat(/\.(?:css|html)$/i.test(record.path),'MANUAL_CONVERSION_REQUIRED')
    const {sfc,...metadata}=component(text,record.path)
    generated=sfc
    asset={...build('component'),entry:id+'.vue',...metadata}
  }
  assertEnvelope(asset)
  const terms=new Set((source.id+' '+record.path+' '+(asset.element??'')+' '+(asset.topics??[]).join(' ')).split(/[^a-z0-9]+/).filter(s=>s.length>2))
  const similarity=[]
  for (const old of existing) {
    const shared=(old.id+' '+old.tags.join(' ')).split(/[^a-z0-9]+/).filter(s=>terms.has(s))
    if (shared.length || old.kind===asset.kind) similarity.push({id:old.id,kind:old.kind,
      reason:shared.length?'shared terms':'same kind',reusable:[...new Set(shared)].sort()})
  }
  similarity.sort((a,b)=>b.reusable.length-a.reusable.length || a.id.localeCompare(b.id,'en'))
  return {asset,generated,similarity:similarity.slice(0,8),reviewRequired:true}
}
