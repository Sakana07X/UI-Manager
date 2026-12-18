<script setup lang="ts">
import { defineAsyncComponent, inject, ref, watch } from 'vue'
import { UiButton, UiToolbar } from '@ui-manager/components'
import { project } from '../../host'
import { t, lang } from '../../preferences'
import { catalog, sources } from '../../components/references'
import type { DesignKitApi } from '../kit/types'
import { selection, useCopy } from '../kit/useDesignKit'

const emit = defineEmits<{ browse:[source:string, entry?:string] }>()
const kit = inject<DesignKitApi>('design-kit-api')!
const { copy, copied, fallback, reset } = useCopy()
const tabs = [
  { id:'palettes', zh:'配色与风格', en:'Palettes', view:defineAsyncComponent(() => import('./PaletteWall.vue')),
    entries:catalog.entries.filter(item => item.palette) },
  { id:'wireframes', zh:'页面骨架', en:'Wireframes', view:defineAsyncComponent(() => import('./WireframeWall.vue')),
    entries:catalog.entries.filter(item => item.sections?.length) },
  { id:'materials', zh:'材质与风格', en:'Surfaces & styles', view:defineAsyncComponent(() => import('./MaterialWall.vue')),
    entries:catalog.entries.filter(item => item.kind==='material' || item.kind==='style') },
] as const
const SourcePanorama = defineAsyncComponent(() => import('./SourcePanorama.vue'))
const active = ref(0)
watch([active, () => project.value?.id], reset, { flush:'sync' })
</script>

<template>
  <div class="visuals">
    <UiToolbar :label="t('视觉分类','Visual collections')">
      <button v-for="(tab,index) in tabs" :key="tab.id" type="button" :data-visual-tab="tab.id"
        :aria-pressed="active===index" @click="active=index">{{ tab[lang] }} · {{ tab.entries.length }}</button>
      <button type="button" data-visual-tab="sources" :aria-pressed="active===tabs.length" @click="active=tabs.length">
        {{ t('来源全景','Sources') }} · {{ catalog.sources.length }}
      </button>
    </UiToolbar>
    <SourcePanorama v-if="active===tabs.length" @browse="emit('browse',$event)" />
    <component v-else :is="tabs[active]!.view" :entries="tabs[active]!.entries" v-slot="sample">
      <div class="meta">{{ sources.get(sample.entry.sourceId)?.name }} · {{ sources.get(sample.entry.sourceId)?.license }}</div>
      <div class="tools">
        <UiButton v-if="'tune' in sample && sample.tune" variant="quiet" :data-material-playground="sample.entry.id" @click="sample.tune">{{ t('体验台调参','Tune in playground') }}</UiButton>
        <UiButton :data-kit-toggle="sample.entry.id" :aria-pressed="kit.has(sample.entry.id)" :variant="kit.has(sample.entry.id)?'primary':'secondary'"
          @click="kit.toggle(selection(sample.entry,sample.snippet))">{{ kit.has(sample.entry.id)?t('已在清单','In kit'):t('加入灵感清单','Add to kit') }}</UiButton>
        <button v-if="sample.snippet" type="button" :data-copy-css="sample.entry.id" aria-live="polite" @click="copy(sample.snippet,sample.entry.id)">
          {{ copied===sample.entry.id?t('已复制','Copied'):t('复制 CSS','Copy CSS') }}
        </button>
        <button type="button" :data-visual-detail="sample.entry.id" @click="emit('browse',sample.entry.sourceId,sample.entry.id)">
          {{ t('查看详情','Details') }} ↗
        </button>
      </div>
      <div v-if="fallback===sample.entry.id" role="status">
        {{ t('请手动复制','Copy manually') }}<pre tabindex="0">{{ sample.snippet }}</pre>
      </div>
    </component>
  </div>
</template>

<style scoped>
.visuals { border-top:1px solid var(--rule); padding-block:.85rem }
[data-visual-tab],.tools button[data-copy-css],.tools button[data-visual-detail] {
  padding:.5rem .6rem; border:1px solid transparent; border-radius:var(--ui-control-radius);
  background:none; color:var(--ui-text-secondary); min-height:2.35rem; font-size:.84rem
}
[data-visual-tab] { border-color:var(--rule); border-radius:2rem; padding-inline:.85rem }
[data-visual-tab]:hover,.tools button:is([data-copy-css],[data-visual-detail]):hover { color:var(--ui-brand); background:var(--wash) }
[data-visual-tab][aria-pressed=true] { background:var(--accent-wash); border-color:currentColor; color:var(--ui-brand); font-weight:650 }
.visuals :deep(.wall) {
  display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr)); gap:1rem; margin-top:1rem
}
.visuals :deep(.sample) {
  min-width:0; padding:.9rem; border:1px solid var(--rule); border-radius:var(--panel-radius); background:var(--paper);
  display:flex; flex-direction:column; gap:.65rem; overflow-wrap:anywhere
}
.visuals :deep(.sample h3) { line-height:1.4 }
.meta { font-size:.8rem; color:var(--ui-text-secondary); margin-top:auto }
.tools { display:flex; align-items:center; flex-wrap:wrap; gap:.25rem; border-top:1px solid var(--rule); padding-top:.65rem }
pre { white-space:pre-wrap; user-select:all; font-size:.8rem }
@container (width < 24rem) {
  [data-visual-tab] { padding-inline:.65rem }
  .tools button:is([data-copy-css],[data-visual-detail]) { padding-inline:.3rem }
}
</style>
