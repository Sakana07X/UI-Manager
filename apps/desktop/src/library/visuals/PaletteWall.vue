<script setup lang="ts">
import { computed, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { useCopy } from '../kit/useDesignKit'
import { dirty, project, requestedPaletteSeeds, requestedScenario } from '../../host'
import { lang, t } from '../../preferences'
import type { catalog } from '../../components/references'
import { contrast, paletteSeeds, paletteCommand } from '../../workbench/model'

type Entry = typeof catalog.entries[number]
const props = defineProps<{ entries:Entry[] }>()
const { copy, copied, fallback, reset } = useCopy()
const writable = computed(() => project.value?.ready && !project.value.readOnly && !dirty.value)
watch([writable, project, lang],reset,{flush:'sync'})
const samples = props.entries.map(entry => {
  const colors = entry.palette!.values
  const snippet = Object.entries(colors).map(([name,value]) => '--palette-'+name+': '+value+';').join('\n')
  const { primary, foreground, background, secondary, accent } = colors
  return { entry, colors, snippet, command:paletteCommand(paletteSeeds(entry)), ratio:contrast(primary,foreground).toFixed(2), faint:contrast(primary,background)<3,
    style:{ '--base':background, '--text':foreground, '--main':primary, '--sub':secondary, '--mark':accent } }
})
</script>

<template>
  <div class="wall">
    <article v-for="{entry,colors,snippet,ratio,style,faint,command} in samples" :key="entry.id" :data-palette="entry.id" class="sample">
      <div class="mini" :class="{faint}" aria-hidden="true" :style="style">
        <div class="top"><i></i><b></b><i></i></div>
        <div class="rail"><b v-for="n in 4" :key="n"></b></div>
        <div class="plot">
          <div><b></b><i></i></div>
          <svg viewBox="0 0 180 42" preserveAspectRatio="none">
            <path d="M0 38L28 23 48 28 85 10 108 20 145 5 180 14V42H0Z" fill="var(--sub)" opacity=".23"/>
            <path d="M0 38L28 23 48 28 85 10 108 20 145 5 180 14" fill="none" :stroke="faint?'currentColor':'var(--main)'" stroke-width="3"/>
          </svg>
          <div><b></b><em></em></div>
        </div>
      </div>
      <div class="title">
        <h3>{{ entry.title[lang] }}</h3>
        <span>{{ t('主色 / 文本','Primary / text') }} {{ ratio }}:1</span>
      </div>
      <div class="values">
        <code v-for="(value,key) in colors" :key="entry.id+':'+key" :title="key" :style="{borderColor:value}">{{ value }}</code>
      </div>
      <slot :entry="entry" :snippet="snippet" />
      <template v-if="writable">
        <RouterLink class="synthesize" to="/studio"
          @click="requestedPaletteSeeds={name:entry.title.en,...paletteSeeds(entry)}">
          {{ t('合成双主题','Synthesize Light/Dark') }} →
        </RouterLink>
        <RouterLink to="/studio"
          @click="requestedScenario={id:entry.id}">{{ t('去页面编排比较','Compare in studio') }} →</RouterLink>
      </template>
      <UiButton v-else variant="secondary" aria-live="polite" @click="copy(command,entry.id)">
        {{ copied===entry.id?t('已复制','Copied'):t('复制离线合成命令','Copy offline synthesis command') }}
      </UiButton>
      <div v-if="fallback===entry.id" role="status">
        {{ t('请手动复制','Copy manually') }}<pre tabindex="0">{{ command }}</pre>
      </div>
    </article>
  </div>
</template>

<style scoped>
.synthesize { display:block; text-align:center; padding:.6rem; background:var(--accent-wash);
  color:var(--ui-brand); border-radius:var(--ui-control-radius); font-weight:600 }
pre { white-space:pre-wrap; user-select:all }
.mini { background:var(--base); color:var(--text); border:1px solid var(--rule); border-radius:.55rem; overflow:hidden;
  display:grid; grid-template-columns:23% 1fr; grid-template-rows:2rem 7.3rem }
.top,.plot div,.title { display:flex; gap:.5rem; align-items:center }
.top { grid-column:1/-1; padding:0 .75rem; border-bottom:1px solid color-mix(in srgb,currentColor 16%,transparent) }
.mini b { display:block; width:40%; height:.32rem; background:currentColor; border-radius:2rem }
.top b { width:22% }
.top i { background:var(--main); width:.85rem; height:.85rem; border-radius:.25rem }
.top i:last-child { margin-left:auto; background:var(--sub); border-radius:50% }
.rail { padding:1rem .6rem; background:color-mix(in srgb,var(--sub) 12%, transparent) }
.rail b { margin-bottom:.8rem; width:80%; opacity:.35 }
.rail b:first-child { background:var(--main); width:100%; opacity:1; height:.55rem }
.plot { padding:.85rem; display:grid; gap:.5rem }
.plot div,.title { justify-content:space-between }
.plot i,.plot em { background:var(--mark); width:18%; height:.6rem; border-radius:1rem }
.plot em { background:var(--main); width:30%; height:1rem; border-radius:.28rem }
.faint :is(.top i,.rail b:first-child,.plot em) { outline:1px solid color-mix(in srgb,currentColor 60%,transparent) }
.plot div:last-child b { opacity:.45 }
svg { width:100%; height:2.7rem }
.title { flex-wrap:wrap }
.title span { padding:.15rem .4rem; background:var(--wash); border-radius:.35rem; font-size:.75rem }
.values { display:grid; gap:.25rem; grid-template-columns:repeat(5,1fr); text-align:center }
code { border-top:.45rem solid; padding-top:.3rem; font-size:clamp(.65rem,2.75cqi,.78rem) }
@media (forced-colors:active) { .mini { border-color:CanvasText } }
</style>
