<script setup lang="ts">
import { computed } from 'vue'
import { UiButton } from '@ui-manager/components'
import { t, lang } from '../../preferences'
import type { Entry } from '../showcase/BuiltinCatalog'
import { injectPlayground } from '../playground/usePlayground'
import { materialSettings, materialTokens } from '../playground/settings'

const props = defineProps<{ entries:Entry[] }>()
defineSlots<{ default(props:{entry:Entry; snippet:string; tune?:()=>void}):unknown }>()
const playground = injectPlayground()
const categories = {
  liquid:{ zh:'液态玻璃', en:'Liquid Glass' },
  frost:{ zh:'磨砂毛玻璃', en:'Frosted Glass' },
  swiss:{ zh:'极简与瑞士实色', en:'Minimal & Swiss' },
  flat:{ zh:'扁平与简洁表面', en:'Flat' },
  oled:{ zh:'暗黑 OLED', en:'Dark OLED' },
  bold:{ zh:'活力与粗野主义', en:'Vibrant & Brutalism' },
  data:{ zh:'数据密集与交互表面', en:'Data-dense & Interactive' },
}
type Category = keyof typeof categories
const styles:Record<string,Category> = {
  glassmorphism:'frost', 'minimalism-and-swiss-style':'swiss', 'accessible-and-ethical':'swiss',
  'flat-design':'flat', 'dark-mode-oled':'oled', brutalism:'bold', 'vibrant-and-block-based':'bold',
}
const themes = {
  liquid:['#fff','#142444','#2249bf'], frost:['#fff','#142444','#5147ce'],
  swiss:['#fff','#171717','#dc2626'], flat:['#ddf8f5','#134e4a','#0d9488'],
  oled:['#000','#fff','#22f3ee'], bold:['#ffec38','#111','#111'], data:['#15233c','#f8fafc','#38bdf8'],
}
const variants:Record<string,string[]> = {
  'accessible-and-ethical':['#fff','#0f172a','#1743af'],
  'vibrant-and-block-based':['#feebfa','#371759','#e11d48'],
  'motion-driven':['#251653','#fff','#c4b5fd'],
  'micro-interactions':['#fff7ed','#7c2d12','#c2410c'],
  'ai-native-ui':['#f5f3ff','#312e81','#7c3aed'],
}
const marks:Record<string,string> = {
  'minimalism-and-swiss-style':'Aa.', 'accessible-and-ethical':'Aa ✓', 'dark-mode-oled':'00:42',
  brutalism:'BOLD', 'vibrant-and-block-based':'POP',
}
function category(entry:Entry):Category {
  if (entry.sourceId==='bilal-liquid-glass') return 'liquid'
  if (entry.sourceId==='glisse') return 'frost'
  return styles[entry.id.replace('uupm-style-','')] ?? 'data'
}
function sample(entry:Entry) {
  const kind = category(entry)
  const glass = kind==='liquid'||kind==='frost'
  const variant = entry.id.replace('uupm-style-','')
  const [base,ink,accent] = variants[variant] ?? themes[kind]
  const settings = materialSettings({
    blur:kind==='liquid'?8:20, radius:entry.id.endsWith('radius')?30:kind==='liquid'?24:glass?14:4,
    opacity:entry.id.endsWith('tint')?85:kind==='liquid'?54:72,
  })
  const tokens = {
    '--surface-solid':base, '--surface-text':ink, '--surface-accent':accent,
    '--surface-radius':settings.radius+'px', ...(glass && materialTokens(settings)),
  }
  const snippet = Object.entries(tokens).map(([key,value]) => key+': '+value+';').join('\n')
  const tune = () => playground.open({ kind:'material', entry, ...settings })
  return { entry, kind, variant, tokens, snippet, glass, tune }
}
const groups = computed(() => {
  const samples = props.entries.map(sample)
  return (Object.keys(categories) as Category[]).map(kind => {
    const rows = samples.filter(row=>row.kind===kind)
    const lead = rows.find(row=>row.glass && row.entry.kind==='material')
    return {kind, cards:lead?[lead]:rows, notes:lead?rows.filter(row=>row!==lead):[]}
  }).filter(group=>group.cards.length)
})
</script>

<template>
  <div class="collections">
    <section v-for="{kind,cards,notes} in groups" :key="kind" :data-material-group="kind">
      <h2>{{ categories[kind][lang] }}</h2>
      <div class="studies">
        <article v-for="{entry,variant,tokens,snippet,glass,tune} in cards" :key="entry.id" class="sample" :data-material="entry.id">
          <div class="scene" :class="[kind,variant,{glass}]" :style="tokens" aria-hidden="true">
            <template v-if="glass">
              <div class="surface"><b>Aa</b>{{ kind==='liquid'?t('液态','Liquid'):t('磨砂','Frost') }}</div>
              <div class="surface solid"><b>Aa</b>{{ t('实色','Solid') }}</div>
            </template>
            <template v-else-if="variant==='motion-driven'">
              <b>240 ms</b>
              <div class="track"><i v-for="n in 7" :key="n" :style="{opacity:n/7}"></i></div>
            </template>
            <template v-else-if="variant==='micro-interactions'">
              <b>{{ t('提醒','Alerts') }}</b><i></i>
            </template>
            <template v-else-if="variant==='ai-native-ui'">
              <b>✦ {{ t('摘要','Summary') }}</b><i></i><i></i>
              <div class="prompt">{{ t('继续提问','Ask a follow-up') }} ↑</div>
            </template>
            <template v-else-if="kind==='data'">
              <b>24,860 <small>+18%</small></b>
              <div v-for="n in 3" :key="n" class="metric">
                0{{ n }} <i :style="{width:(90-n*19)+'%'}"></i><span>{{ 98-n*17 }}%</span>
              </div>
            </template>
            <template v-else>
              <b>{{ marks[variant] ?? 'Aa' }}</b>
              <i></i><i></i><i></i>
            </template>
          </div>
          <h3>{{ entry.title[lang] }}</h3>
          <p>{{ entry.recommendation[lang] }}</p>
          <UiButton variant="secondary" :data-material-playground="entry.id" @click="tune">{{ t('体验台调参','Tune in playground') }}</UiButton>
          <slot :entry="entry" :snippet="snippet"/>
        </article>
      </div>
      <details v-if="notes.length">
        <summary>{{ t('实现要点（'+notes.length+' 条）','Implementation notes ('+notes.length+')') }}</summary>
        <article v-for="{entry,snippet,tune} in notes" :key="entry.id" :data-material="entry.id">
          <h3>{{ entry.title[lang] }}</h3>
          <p>{{ entry.recommendation[lang] }}</p>
          <slot :entry="entry" :snippet="snippet" :tune="tune"/>
        </article>
      </details>
    </section>
  </div>
</template>

<style scoped>
.collections,.studies { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem; margin-top:1rem }
@container (width >= 42rem) {
  .collections { grid-template-columns:repeat(2,minmax(0,1fr)) }
  :is([data-material-group=swiss],[data-material-group=bold],[data-material-group=data]) { grid-column:1/-1 }
  .studies { grid-template-columns:repeat(auto-fit,minmax(20rem,1fr)) }
}
@container (width >= 85rem) {
  .collections { grid-template-columns:repeat(4,minmax(0,1fr)) }
  .collections :is([data-material-group=liquid],[data-material-group=frost],[data-material-group=swiss],[data-material-group=bold]) { grid-column:span 2 }
}
section { min-width:0 }

h2 { font-size:1rem }
p { font-size:.84rem; color:var(--ui-text-secondary) }
details { border-bottom:1px solid var(--rule) }
summary { cursor:pointer; padding:.8rem .2rem; color:var(--ui-brand); font-weight:600 }
details article { padding:.7rem .2rem; border-top:1px solid var(--rule); overflow-wrap:anywhere }
details h3 { font-size:.9rem }
.scene { display:flex; gap:.6rem; padding:1rem; border-radius:.6rem; min-height:10rem; align-items:center;
  background:var(--surface-solid); color:var(--surface-text); border:1px solid var(--rule) }
.scene b { font-size:2.1rem; letter-spacing:-.045em; margin-right:auto }
.scene i { width:12%; height:3rem; background:var(--surface-accent) }
.flat i+i { background:var(--ui-warning); border-radius:2rem }
.flat i:last-child { background:var(--ui-info); border-radius:.5rem }
.swiss { background-image:linear-gradient(color-mix(in srgb,currentColor 13%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,currentColor 13%,transparent) 1px,transparent 1px); background-size:1.5rem 1.5rem }
.swiss i { height:.4rem; background:currentColor }
.swiss i:last-child { align-self:flex-start; aspect-ratio:1; height:auto; background:var(--surface-accent) }
.bold b { padding:.2rem .6rem; border:3px solid; box-shadow:5px 5px; transform:rotate(-5deg) }
.bold i { width:6%; transform:skew(-12deg) }
.oled b { border:1px solid var(--surface-accent); padding:.2rem .6rem; border-radius:2rem; box-shadow:0 0 18px color-mix(in srgb,var(--surface-accent) 32%,transparent) }
.oled i { width:5%; border-radius:2rem }
.oled i+i { height:1.5rem }
.data { display:grid; gap:.25rem; font-variant-numeric:tabular-nums }
.data b { font-size:1.3rem }
.accessible-and-ethical b { border:3px solid var(--surface-accent); padding:.2rem .45rem; border-radius:.5rem }
.vibrant-and-block-based i { width:12%; background:var(--surface-accent); border-radius:50%; transform:none }
.track { display:flex; justify-content:space-between }
.track i { height:2rem; border-radius:.5rem }
.micro-interactions { display:flex; justify-content:center }
.micro-interactions b { margin:0 }
.micro-interactions i { width:4rem; height:2.2rem; padding:.3rem; border-radius:2rem }
.micro-interactions i::after { content:''; display:block; margin-left:auto; height:100%; aspect-ratio:1; border-radius:50%; background:var(--surface-solid) }
.ai-native-ui i { width:85%; height:.3rem }
.ai-native-ui i+i { width:54% }
.prompt { border:1px solid var(--surface-accent); padding:.5rem .8rem; border-radius:2rem; font-size:.85rem }
small { color:var(--surface-accent) }
.metric { display:grid; grid-template-columns:2rem 1fr 3rem; align-items:center; font-size:.8rem; border-top:1px solid color-mix(in srgb,currentColor 24%,transparent); padding-top:.3rem }
.metric i { height:.32rem }
.glass { align-items:stretch; background:radial-gradient(circle at 22% 10%,var(--ui-warning-subtle) 0 24%,transparent 25%),
  radial-gradient(circle at 73% 92%,var(--ui-info-subtle) 0 28%,transparent 29%),linear-gradient(135deg,var(--ui-danger),var(--ui-brand) 45%,var(--ui-info)) }
.frost { background:repeating-linear-gradient(62deg,color-mix(in srgb,var(--surface-solid) 28%,transparent) 0 1rem,transparent 1rem 2rem),linear-gradient(110deg,var(--ui-brand),var(--ui-info-subtle) 50%,var(--ui-success)) }
.surface { flex:1; display:grid; align-content:center; justify-items:center; background:var(--surface-solid);
  border-radius:var(--radius); border:1px solid var(--surface-solid); font-weight:650 }
.surface b { margin:0 }
@supports (backdrop-filter:blur(1px)) {
  @media (prefers-reduced-transparency:no-preference) and (forced-colors:none) {
    .glass .surface:first-child { background:color-mix(in srgb,var(--surface-solid) var(--opacity),transparent); backdrop-filter:blur(var(--blur)) }
    .liquid .surface:first-child { box-shadow:inset 3px 3px 3px var(--surface-solid),inset -4px -5px 8px color-mix(in srgb,var(--surface-solid) 68%,transparent),0 8px 15px color-mix(in srgb,var(--surface-text) 25%,transparent) }
  }
}
@media (forced-colors:active) {
  .scene { background:Canvas }
  .surface,.scene i { border:1px solid CanvasText }
}
</style>
