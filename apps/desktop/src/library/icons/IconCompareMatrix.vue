<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { UiIcon as SpriteIcon } from '@ui-manager/components'
import symbols from '../../assets/public-icons.svg?raw'
import sprite from '../../assets/public-icons.svg?no-inline'
import { lang, t } from '../../preferences'
import { iconSelection, packs, useCopy } from '../kit/useDesignKit'
import type { DesignKitApi } from '../kit/types'

const kit = inject<DesignKitApi>('design-kit-api')!
const { copy, copied, fallback, reset } = useCopy()
defineProps<{ready:boolean}>()
defineEmits<{search:[]}>()
const query = defineModel<string>({required:true})
const prefix = ref('')
const matrix = ref(false)
const size = ref(24)
watch([query,prefix,matrix,lang,kit.items],reset,{ flush:'sync' })

// The pinned sprite shares an alias list across packs even when names differ.
const icons = Array.from(symbols.matchAll(/<symbol id="([a-z]+:[a-z0-9-]+)" [^>]*data-aliases="([^"]+)"/g),
  ([,id,aliases]) => ({ id:id!, aliases:aliases!.split('|'), item:iconSelection(id!) }))
type Icon = typeof icons[number]
const concepts = new Map<string,Icon[]>()
for (const icon of icons) {
  const key = icon.aliases[0]!
  const row = concepts.get(key) ?? []
  row[packs.indexOf(icon.item.sourceId)] = icon
  concepts.set(key,row)
}
const columns = ['Lucide','Tabler','Phosphor','Heroicons']
const matches = computed(() => {
  const term = query.value.trim().toLowerCase()
  const pool = icons.filter(icon => !prefix.value || icon.item.sourceId === prefix.value)
  const exact = pool.filter(icon => icon.aliases.includes(term))
  return exact.length ? exact : pool.filter(icon => icon.id.includes(term) || icon.aliases.some(a => a.includes(term)))
})
const rows = computed(() => {
  if (!matrix.value) return [{ name:'', cells:matches.value }]
  const keys = new Set(matches.value.map(icon => icon.aliases[0]!))
  return Array.from(keys,key => {
    const row = concepts.get(key)!
    const name = t(key,row[0]!.aliases.find(a => /^[a-z]/.test(a))!)
    return { name, cells:prefix.value ? row.filter(icon => icon.item.sourceId === prefix.value) : row }
  })
})
</script>

<template>
  <div class="browser" data-public-icons>
    <form class="controls" role="search" @submit.prevent="$emit('search')">
      <input v-model="query" data-public-icon-query :data-icon-query="ready || undefined" type="search" maxlength="96" :spellcheck="false"
        :aria-label="t('按中英文或图标 ID 搜索','Search by alias or icon ID')" :placeholder="t('搜索图标 · 设置 / settings','Find icons or IDs')">
      <select v-model="prefix" :aria-label="t('图标来源','Icon source')">
        <option value="">{{ t('全部来源','All sources') }}</option>
        <option v-for="(pack,i) in packs" :key="pack" :value="pack">{{ columns[i] }}</option>
      </select>
      <slot name="actions"/>
    </form>
    <slot/>
    <div class="controls">
      <div class="switch">
        <button type="button" data-icon-view="grid" :aria-pressed="!matrix" @click="matrix=false">
          {{ t('按库网格','Grid') }} · {{ icons.length }} {{ t('图标','icons') }}
        </button>
        <button type="button" data-icon-view="matrix" :aria-pressed="matrix" @click="matrix=true">
          {{ t('四库横评','Compare') }} · {{ concepts.size }} {{ t('概念','concepts') }}
        </button>
      </div>
      <div class="switch" role="group" :aria-label="t('图标尺寸','Icon size')">
        <button v-for="n in [16,20,24,32]" :key="n" type="button" :data-icon-size="n"
          :aria-pressed="size===n" @click="size=n">{{ n }}px</button>
      </div>
    </div>
    <p v-if="matches.length">{{ t('点击图标复制 ID，点击 Vue 复制调用代码。','Click an icon to copy its ID or Vue for code.') }}
      <span v-if="ready">{{ t('搜索项目图标后可插入草稿。','Search the project to insert an icon into a draft.') }}</span>
    </p>
    <p v-else role="status">{{ t('无匹配图标','No icons found') }}</p>
    <div v-if="matrix && matches.length" class="columns" :class="{ single:prefix }">
      <span>{{ t('概念','Concept') }}</span>
      <span v-for="name in prefix ? [columns[packs.indexOf(prefix)]] : columns" :key="name">{{ name }}</span>
    </div>
    <section v-for="{name,cells} in rows" :key="name" :data-icon-concept="name || undefined"
      :class="{ matrix, grid:!matrix, single:matrix && prefix }" :aria-label="name || t('图标网格','Icon grid')">
      <h3 v-if="matrix">{{ name }}</h3>
      <div v-for="{id,item} in cells" :key="id" class="cell">
        <button type="button" :data-public-icon="id" :aria-label="t('复制 ID ','Copy ID ')+id" @click="copy(id,id)">
          <SpriteIcon :sprite="sprite" :name="id" :size="size"/>
          <code>{{ id }}</code>
        </button>
        <div class="tools">
          <button type="button" :data-copy-vue="id" :aria-label="t('复制 Vue 代码 ','Copy Vue code ')+id"
            @click="copy(item.snippet!,item.id)">Vue</button>
          <button type="button" :data-kit-toggle="item.id" :aria-pressed="kit.has(item.id)"
            :aria-label="t('加入灵感清单 ','Add to kit ')+id" @click="kit.toggle(item)">
            {{ kit.has(item.id) ? t('已选','Selected') : t('加入灵感清单','Add to kit') }}
          </button>
        </div>
        <small v-if="copied===id || copied===item.id" role="status">{{ t('已复制','Copied') }}</small>
        <template v-if="fallback===id || fallback===item.id">
          <small role="status">{{ t('请手动复制','Copy manually') }}</small>
          <pre tabindex="0">{{ fallback===id ? id : item.snippet }}</pre>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.browser { container-type:inline-size; min-width:0; font-size:.875rem }
.controls,.switch,.tools { display:flex; align-items:center; flex-wrap:wrap; gap:.5rem }
.controls { justify-content:space-between; margin-block:.75rem }
.switch { background:var(--wash); border-radius:var(--ui-control-radius); padding:.25rem; gap:.15rem }
button,input,select { border-radius:var(--ui-control-radius); padding:.45rem .65rem; min-width:0; color:inherit; font:inherit }
button { min-height:2.1rem; overflow-wrap:anywhere; border:0; background:transparent; cursor:pointer }
button:focus-visible { outline:2px solid var(--focus); outline-offset:1px }
button:hover { background:var(--accent-wash) }
button[aria-pressed=true] { background:var(--ui-brand); color:var(--ui-text-inverse) }
input,select { border:1px solid var(--ui-border-default); background:var(--ui-bg-surface); min-height:2.5rem }
input { flex:1 1 12rem }
p { font-size:.8125rem; color:var(--ui-text-secondary); margin-block:.75rem }
.grid,.matrix,.columns { display:grid; gap:.5rem }
.grid { grid-template-columns:repeat(auto-fill,minmax(min(10rem,100%),1fr)) }
.matrix,.columns { grid-template-columns:6rem repeat(4,minmax(0,1fr)); text-align:center; padding-block:.5rem }
.columns { font-weight:600; color:var(--ui-text-secondary) }
.matrix { border-top:1px solid var(--rule) }
h3 { font-size:.9rem; align-self:center; overflow-wrap:anywhere; text-align:start }
.cell { display:grid; grid-template-rows:1fr auto; background:var(--ui-bg-surface); min-width:0; border:1px solid var(--ui-border-subtle); border-radius:var(--ui-control-radius) }
[data-public-icon] { display:grid; grid-template-rows:2.25rem auto; justify-items:center; align-items:center; gap:.35rem; padding:.65rem .25rem .35rem }
code { font-size:.75rem; overflow-wrap:anywhere; min-width:0 }
.tools { justify-content:center; gap:.2rem; padding:.25rem; color:var(--ui-brand); font-size:.8rem; border-top:1px solid var(--ui-border-subtle) }
.tools button { padding:.25rem .45rem }
small,pre { text-align:center; padding:.3rem; overflow-wrap:anywhere }
pre { font-size:.8rem; white-space:pre-wrap; user-select:all }
@container (max-width: 45rem) {
  .columns { display:none }
  .matrix { grid-template-columns:repeat(4,minmax(0,1fr)) }
  h3 { grid-column:1/-1 }
}
@container (max-width: 35rem) {
  .matrix,.grid { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .switch { flex:1 1 100%; font-size:.8rem }
  .switch button { flex:auto; padding-inline:.3rem }
}
.single { grid-template-columns:6rem minmax(0,1fr) }
.single h3 { grid-column:1 }
</style>
