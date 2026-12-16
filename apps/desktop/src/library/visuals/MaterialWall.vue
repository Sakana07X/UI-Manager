<script setup lang="ts">
import { computed } from 'vue'
import { sources, type catalog } from '../../components/references'
import { t, lang } from '../../preferences'

const props = defineProps<{ entries:typeof catalog.entries }>()
const themes: Record<string, [string,string,string,number]> = {
  'minimalism-and-swiss-style':['#ffffff','#171717','#dc2626',0],
  brutalism:['#fff35b','#131313','#080808',0],
  'vibrant-and-block-based':['#feebfa','#371759','#e11d48',6],
  'dark-mode-oled':['#050505','#ffffff','#22d3ee',12],
  'accessible-and-ethical':['#ffffff','#0f172a','#1743af',6],
  'flat-design':['#ecfeff','#134e4a','#0d9488',2],
  'motion-driven':['#251653','#ffffff','#c4b5fd',22],
  'micro-interactions':['#fff7ed','#7c2d12','#f97316',16],
  'data-dense-dashboard':['#15233c','#f8fafc','#38bdf8',4],
  'ai-native-ui':['#f5f3ff','#312e81','#7c3aed',18],
}

function sample(entry: typeof props.entries[number]) {
  const theme = themes[entry.id.replace('uupm-style-','')]
  const [base,ink,accent,radius] = theme ?? ['#ffffff','#142444','#2249bf',entry.id.endsWith('radius')?30:16]
  const control = entry.id.split('-').at(-1)
  const toolbar = control==='toolbar' || control==='group'
  const blur = control==='contrast' ? 20 : 10
  const alpha = control==='tint' ? 85 : 58
  const tokens = {
    '--surface-solid':base, '--surface-text':ink, '--surface-accent':accent, '--surface-radius':radius+'px',
    ...(!theme && { '--surface-tint':'rgb(255 255 255 / '+alpha+'%)', '--surface-blur':blur+'px' }),
  }
  const snippet = Object.entries(tokens).map(([key,value]) => key+': '+value+';').join('\n')
  return { entry, tokens, snippet, glass:!theme, toolbar, control }
}

const groups = computed(() => [...new Set(props.entries.map(entry => entry.sourceId))].reverse().map(id => ({
  source:sources.get(id)!, samples:props.entries.filter(entry => entry.sourceId===id).map(sample),
})))
</script>

<template>
  <p class="caption">{{ t('本地示意与可复制的示例令牌。玻璃效果旁附实色对照。','Local studies with sample tokens. Glass is paired with a solid fallback.') }}</p>
  <section v-for="{source,samples} in groups" :key="source.id">
    <h2>{{ source.name }} · {{ samples.length }}</h2>
    <div class="wall">
      <article v-for="{entry,tokens,snippet,glass,toolbar,control} in samples" :key="entry.id" class="sample" :data-material="entry.id">
        <div class="scene" :class="{glass,toolbar}" :data-control="control" :style="tokens" aria-hidden="true">
          <div class="surface">
            <b>{{ toolbar ? 'B　I　U' : 'Aa' }}</b>
            <div class="lines"><i></i><i></i></div>
            <span>{{ glass?t('磨砂','Frost'):t('样式','Style') }}</span>
          </div>
          <div v-if="glass" class="surface solid">
            <b>{{ toolbar ? 'B　I　U' : 'Aa' }}</b><div class="lines"><i></i><i></i></div>
            <span>{{ t('实色','Solid') }}</span>
          </div>
        </div>
        <h3>{{ entry.title[lang] }}</h3>
        <p>{{ entry.recommendation[lang] }}</p>
        <slot :entry="entry" :snippet="snippet"/>
      </article>
    </div>
  </section>
</template>

<style scoped>
.caption { margin-block:1rem }
section { margin-top:1.25rem }
p { font-size:.84rem; color:var(--ui-text-secondary) }
.scene { display:flex; gap:.65rem; padding:1rem; background:var(--wash); border-radius:.6rem }
.glass { background:radial-gradient(circle at 70% 88%,var(--ui-warning-subtle) 0 21%,transparent 21.5%),
  radial-gradient(circle at 25% 22%,var(--ui-info-subtle) 0 22%,transparent 22.5%),
  linear-gradient(130deg,var(--ui-brand),var(--ui-info) 52%,var(--ui-success)) }
.surface { flex:1; padding:.75rem; display:grid; gap:.55rem; background:var(--surface-solid);
  border-radius:var(--surface-radius); color:var(--surface-text); border:1px solid var(--surface-solid);
  box-shadow:0 5px 10px color-mix(in srgb,var(--ui-text-primary) 10%,transparent) }
.surface b { font-size:1.35rem; letter-spacing:-.05em }
.lines { display:grid; gap:.35rem }
.lines i { width:92%; height:.32rem; background:var(--surface-accent); border-radius:inherit }
.lines i+i { width:58%; background:currentColor; opacity:.45 }
.surface span { justify-self:start; padding:.1rem .5rem; font-size:.78rem; background:var(--surface-solid); border-radius:.4rem }
.toolbar { align-items:center; min-height:9rem }
.toolbar b { font-size:1rem; text-align:center }
.toolbar .lines { display:none }
.toolbar span { justify-self:center }
[data-control=sidebar] .surface:first-child { flex:.55 }
[data-control=popover] b::after,[data-control=dialog] b::after { content:'×'; float:right; font-size:1rem }
@supports (backdrop-filter:blur(1px)) {
  @media (prefers-reduced-transparency:no-preference) and (forced-colors:none) {
    .glass .surface:first-child { background:var(--surface-tint); backdrop-filter:blur(var(--surface-blur)) }
  }
}
@media (forced-colors:active) {
  .scene { background:Canvas }
  .surface { border-color:CanvasText }
}
</style>
