<script setup lang="ts">
import { defineAsyncComponent, inject, nextTick, onDeactivated, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { UiButton, UiToolbar } from '@ui-manager/components'
import { project } from '../host'
import { t, lang } from '../preferences'
import LibraryLayout from '../ui-gen/library.layout.vue'
import { usePlayground } from '../library/playground/usePlayground'
const LivePlaygroundDrawer = defineAsyncComponent(() => import('../library/playground/LivePlaygroundDrawer.vue'))
const ComponentHub = defineAsyncComponent(() => import('../library/showcase/ComponentHub.vue'))
import IconLab from '../components/IconLab.vue'
import ToolIcon from '../components/ToolIcon.vue'
import { catalog, sources } from '../components/references'
import { useLibraryBrowser } from '../library/useLibraryBrowser'
import ReferenceFilters from '../library/ReferenceFilters.vue'
import ReferenceList from '../library/ReferenceList.vue'
import ReferenceDetail from '../library/ReferenceDetail.vue'
import { useDesignKit } from '../library/kit/useDesignKit'

const DesignKitTray = defineAsyncComponent(() => import('../library/kit/DesignKitTray.vue'))
const VisualCatalog = defineAsyncComponent(() => import('../library/visuals/VisualCatalog.vue'))
const PrivateLibraryPanel = defineAsyncComponent(() => import('../library/kit/PrivateLibraryPanel.vue'))
const kit = useDesignKit()
provide('design-kit-api', kit)
const playground = usePlayground()
onDeactivated(playground.close)
provide('live-playground', playground)
const openPrivate = inject<() => void>('open-private-library')
const browser = useLibraryBrowser()
const { active, origin, mobileDetail, detail } = browser
const modes = [
  { id:'components', zh:'交互微件与组件', en:'Widgets & components' },
  { id:'visuals', zh:'配色、材质与骨架', en:'Palettes, materials & wireframes' },
  { id:'icons', zh:'图标横评', en:'Icon comparison' },
  { id:'design', zh:'设计规范参考', en:'Design references' },
] as const
type Mode = typeof modes[number]['id']
const panel = ref<Mode>(mobileDetail.value ? 'design' : 'components')
const sub = ref<'catalog'|'private'>('catalog')
const initial = ref('')

function show(mode: Mode, id = '') {
  initial.value = id
  sub.value = 'catalog'
  panel.value = mode
}

async function browse(source: string, entry?: string) {
  browser.source.value = source
  browser.search.value = browser.category.value = ''
  browser.limit.value = Math.max(30, browser.matches.value.findIndex(row => row.entry.id === entry)+1)
  show('design')
  if (!entry) {
    browser.chosen.value = ''
    return browser.back()
  }
  await browser.select(entry)
  const list = browser.results.value
  const current = list?.querySelector<HTMLElement>('[aria-current=true]')
  if (list && current) list.scrollTop = current.offsetTop - list.clientHeight/2
}

const route = useRoute()
watch(() => route.query.source, id => {
  if (typeof id==='string' && sources.has(id)) void browse(id)
}, { immediate:true })

async function returnToReference() {
  const trigger = initial.value !== 'Combobox' ? '[data-open-motion]' : '[data-open-combobox]'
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
        <UiButton v-if="openPrivate" variant="secondary" data-library-private @click="openPrivate">
          <ToolIcon name="folder" size="1rem" /> {{ t('私有库与收录','Private imports') }}
        </UiButton>
        <DesignKitTray />
        <div class="modes">
          <UiToolbar :label="t('浏览内容','Browse library')">
            <button v-for="mode in modes" :key="mode.id" type="button" :data-library-panel="mode.id"
              :aria-pressed="panel === mode.id" @click="show(mode.id)">{{ mode[lang] }}</button>
          </UiToolbar>
        </div>
      </header>
    </template>
    <template #knowledge-library>
      <section class="library" aria-labelledby="library-title">
        <ComponentHub v-if="panel==='components'" :key="initial" :initial="initial"
          :disabled="playground.disabled.value" @back="returnToReference" />
        <IconLab v-else-if="panel==='icons'" />
        <VisualCatalog v-else-if="panel==='visuals'" @browse="browse" />
        <template v-else>
          <UiToolbar :label="t('参考范围','Reference collection')">
            <button type="button" data-design-sub="catalog" :aria-pressed="sub==='catalog'" @click="sub='catalog'">
              {{ t('全部规范参考','All references') }}
            </button>
            <button type="button" data-design-sub="private" :aria-pressed="sub==='private'" @click="sub='private'">
              {{ t('本地私有素材','Private assets') }}
            </button>
          </UiToolbar>
          <PrivateLibraryPanel v-if="sub==='private'" :key="project?.id" @open="openPrivate?.()" />
          <div v-else class="browser" :class="{ reading: mobileDetail }">
            <div class="controls"><ReferenceFilters :browser="browser" /></div>
            <div v-if="active && origin" class="split">
              <ReferenceList :browser="browser" />
              <ReferenceDetail :browser="browser" @combobox="show('components','Combobox')" @motion="show('components',$event)" />
            </div>
            <div v-else class="empty" data-design-empty>
              <h2>{{ catalog.entries.length ? t('没有匹配的参考','No matching references') : t('当前版本没有可用的设计参考','No references in this version') }}</h2>
              <p v-if="catalog.entries.length">{{ t('更换关键词，或清除筛选条件。','Try another search or clear the filters.') }}</p>
            </div>
          </div>
        </template>
      </section>
    </template>
  </LibraryLayout>
  <LivePlaygroundDrawer v-if="playground.spec.value" :spec="playground.spec.value" />
</template>

<style scoped>
header { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem }
h1 { margin-inline-end:auto }
.modes { flex-basis:100% }
:is([data-library-panel],[data-design-sub]) {
  padding:.5rem .6rem; min-block-size:2.5rem; border:0; border-radius:var(--ui-control-radius);
  background:none; color:var(--ui-text-secondary)
}
:is([data-library-panel],[data-design-sub]):hover { background:var(--ui-bg-subtle) }
:is([data-library-panel],[data-design-sub])[aria-pressed=true] { background:var(--accent-wash); color:var(--ui-brand); font-weight:650 }
[data-design-sub] { border:1px solid var(--rule); border-radius:2rem }
.library { container-type:inline-size; min-inline-size:0; font-size:.9rem }
.split { display:grid; grid-template-columns:minmax(14rem,34%) minmax(0,1fr); border-block-start:1px solid var(--rule) }
.empty { padding-block:3rem; text-align:center }
@container (width < 40rem) {
  .split { display:block }
  .browser:not(.reading) article,.reading :is(.controls,.results) { display:none }
}
@media (width < 32rem) {
  h1 { flex-basis:100% }
  [data-library-panel] { flex:1 1 45% }
}
@media (width < 70rem) {
  :is([data-library-panel],[data-design-sub]) { padding-inline:.45rem }
}
@media (forced-colors:active) {
  :is([data-library-panel],[data-design-sub])[aria-pressed=true] { border-inline-start:3px solid Highlight }
}
</style>
