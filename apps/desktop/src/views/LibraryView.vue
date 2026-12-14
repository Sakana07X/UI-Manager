<script setup lang="ts">
import { defineAsyncComponent, inject, nextTick, ref } from 'vue'
import { UiButton, UiToolbar } from '@ui-manager/components'
import { project, context } from '../host'
import { t, lang } from '../preferences'
import LibraryLayout from '../ui-gen/library.layout.vue'
import MotionCompare from '../components/MotionCompare.vue'
import UpstreamPanel from '../components/upstream/UpstreamPanel.vue'
import IconLab from '../components/IconLab.vue'
import ToolIcon from '../components/ToolIcon.vue'
import { catalog } from '../components/references'
import { useLibraryBrowser } from '../library/useLibraryBrowser'
import ReferenceFilters from '../library/ReferenceFilters.vue'
import ReferenceList from '../library/ReferenceList.vue'
import ReferenceDetail from '../library/ReferenceDetail.vue'

const Pilots = defineAsyncComponent(() => import('../library/pilots/InteractivePilots.vue'))
const openPrivate = inject<() => void>('open-private-library')
const browser = useLibraryBrowser()
const { active, origin, mobileDetail, detail } = browser
const modes = [
  { id:'design', zh:'设计参考', en:'References' },
  { id:'components', zh:'上游组件', en:'Upstream components' },
  { id:'motion', zh:'动效对比', en:'Compare motion' },
  { id:'icons', zh:'项目图标与 SVG', en:'Project icons & SVG' },
  { id:'pilots', zh:'交互试点', en:'Interactive pilots' },
] as const
type Mode = typeof modes[number]['id']
const panel = ref<Mode>('design')
const preferred = ref<'Combobox'>()
const motionOrigin = ref('')

function show(mode: Mode, id = '') {
  preferred.value = id === 'Combobox' ? id : undefined
  motionOrigin.value = mode === 'motion' ? id : ''
  panel.value = mode
}

async function returnToReference() {
  const trigger = panel.value === 'motion' ? '[data-open-motion]' : '[data-open-combobox]'
  show('design')
  await nextTick()
  detail.value?.querySelector<HTMLButtonElement>(trigger)?.focus()
}
</script>

<template>
  <LibraryLayout>
    <template #library-header>
      <header>
        <h1 id="library-title">{{ t('设计库','Design library') }}</h1>
        <div class="modes">
          <UiToolbar :label="t('浏览内容','Browse library')">
            <button v-for="mode in modes" :key="mode.id" type="button" :data-library-panel="mode.id"
              :aria-pressed="panel === mode.id" @click="show(mode.id)">{{ mode[lang] }}</button>
          </UiToolbar>
        </div>
        <UiButton v-if="openPrivate" variant="secondary" data-library-private aria-haspopup="dialog" @click="openPrivate">
          <ToolIcon name="folder" size="1rem" /> {{ t('私有库与收录','Private imports') }}
        </UiButton>
      </header>
    </template>
    <template #knowledge-library>
      <section class="library" aria-labelledby="library-title">
        <UpstreamPanel v-if="panel==='components'" :initial="preferred" @back="returnToReference" />
        <MotionCompare v-else-if="panel==='motion'" :key="project?.id" :disabled="context?.motion==='none'"
          :initial="motionOrigin" @back="returnToReference" />
        <IconLab v-else-if="panel==='icons'" />
        <Pilots v-else-if="panel==='pilots'" />
        <div v-else class="browser" :class="{ reading: mobileDetail }">
          <div class="controls"><ReferenceFilters :browser="browser" /></div>
          <div v-if="active && origin" class="split">
            <ReferenceList :browser="browser" />
            <ReferenceDetail :browser="browser" @combobox="show('components','Combobox')" @motion="show('motion',$event)" />
          </div>
          <div v-else class="empty" data-design-empty>
            <h2>{{ catalog.entries.length ? t('没有匹配的参考','No matching references') : t('当前版本没有可用的设计参考','No references in this version') }}</h2>
            <p v-if="catalog.entries.length">{{ t('更换关键词，或清除筛选条件。','Try another search or clear the filters.') }}</p>
          </div>
        </div>
      </section>
    </template>
  </LibraryLayout>
</template>

<style scoped>
header { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:.75rem }
[data-library-panel] {
  padding:.5rem .6rem; min-block-size:2.5rem; border:0; border-radius:var(--ui-control-radius);
  background:none; color:var(--ui-text-secondary)
}
[data-library-panel]:hover { background:var(--ui-bg-subtle) }
[data-library-panel][aria-pressed=true] { background:var(--accent-wash); color:var(--ui-brand); font-weight:650 }
.library { container-type:inline-size; min-inline-size:0; font-size:.9rem }
.split { display:grid; grid-template-columns:minmax(14rem,34%) minmax(0,1fr); border-block-start:1px solid var(--rule) }
.empty { padding-block:3rem; text-align:center }
@container (width < 40rem) {
  .split { display:block }
  .browser:not(.reading) article,.reading :is(.controls,.results) { display:none }
}
@media (70rem <= width < 86rem) {
  header:lang(en) .modes { order:1; flex-basis:100% }
}
@media (width < 70rem) {
  header { display:grid; grid-template-columns:1fr auto }
  .modes { grid-column:1/-1; grid-row:2 }
  [data-library-panel] { padding-inline:.45rem }
}
@media (forced-colors:active) {
  [data-library-panel][aria-pressed=true] { border-inline-start:3px solid Highlight }
}
</style>
