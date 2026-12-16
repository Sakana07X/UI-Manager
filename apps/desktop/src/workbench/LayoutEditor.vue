<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { UiToolbar } from '@ui-manager/components'
import { useStudioLanguage } from './language'
const {lang,t} = useStudioLanguage()
import { grids, pack, slots, unique, type Block, type DocumentState, type Draft, type Page, type Row } from './model'

const props = defineProps<{ project:DocumentState; draft:Draft; page:Page; planning:boolean; singleImport:boolean }>()
const emit = defineEmits<{ status:[value:string] }>()
// Existing business views require an exact set of named slots. The studio
// can reorder those slots, but it cannot rewrite their Vue bindings.
const active=defineModel<string>('active',{required:true})
const selection = ref('')
const selected = computed(()=>props.project.library.components.find(item=>item.id===selection.value))
const drag = ref<{ region:string; id:string }>()
const panel = ref<HTMLElement>()
function reveal(id:string) {
  const item=Array.from(panel.value?.querySelectorAll<HTMLDetailsElement>('[data-edit-block]') ?? [])
    .find(el=>el.dataset.editBlock===id)
  if (!item?.isConnected) return
  active.value=id
  item.open=true
  item.querySelector('summary')?.focus({preventScroll:true})
  item.scrollIntoView({block:'nearest'})
}
defineExpose({reveal})
function locate(selector:string) {
  const target=panel.value?.closest('.studio')?.querySelector<HTMLElement>(selector)
  target?.focus({preventScroll:true})
  target?.scrollIntoView({block:'center'})
}
const targets = computed(() => [
  ...props.page.overlays.map(o => 'overlay:' + o.id),
  ...props.draft.pages.filter(p => p.id !== props.page.id).map(p => 'route:' + p.id),
])
function move(region:string, rows:Row[], from:number, to:number) {
  if (to < 0 || to >= rows.length || from < 0 || to === from) return
  const item = rows.splice(from,1)[0]!
  rows.splice(to,0,item)
  const name = item.blocks[0]!.id
  nextTick(() => {
    const handle = Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('[data-move]') ?? [])
      .find(b => b.dataset.move === name)
    handle?.focus({preventScroll:true})
    handle?.scrollIntoView({block:'nearest'})
    emit('status', name + ' · ' + region + ' · ' + (to+1) + ' / ' + rows.length)
  })
}
function drop(region:string,rows:Row[],to:number) {
  if (drag.value?.region === region) move(region,rows,rows.findIndex(row => row.blocks[0]?.id === drag.value?.id),to)
  drag.value = undefined
}
function insert(kind:'component'|'slot'|'overlay') {
  const page = props.page
  if(!props.planning)return
  const component=kind==='component'?selected.value?.id:undefined
  if(kind==='component' && !component)return
  const id = unique(kind==='overlay'?'overlay':'slot', [...slots(page),...page.overlays].map(b=>b.id))
  if(kind==='overlay')page.overlays.push({id})
  else {
    const rows = page.regions.main ?? Object.values(page.regions)[0]
    if(!rows)return
    rows.push({grid:'12',blocks:[{id,span:12,...(component?{component}:{})}]})
  }
  emit('status',id+t(' 已加入草稿，请在业务视图中绑定此插槽。',' added to the draft. Bind this slot in the view.'))
}
function removeBlock(rows:Row[],row:Row,block:Block) {
  if (slots(props.page).length <= 1) return
  if (row.blocks.length === 1) {
    if (rows.length === 1) return
    rows.splice(rows.indexOf(row),1)
  } else {
    row.blocks.splice(row.blocks.indexOf(block),1)
    row.grid = row.blocks.length === 2 ? '6+6' : '12'
    for (const entry of row.blocks) entry.span = 12 / row.blocks.length
    delete row.columns
    delete row.tabletGrid
    delete row.mobileGrid
  }
  if(active.value===block.id) active.value=''
  emit('status',t('已移除 ','Removed ') + block.id)
}
function removeOverlay(id:string) {
  const used = slots(props.page).filter(b => b.interactions?.some(a => a.target === 'overlay:' + id))
  if (used.length) return emit('status',t('请先解除绑定：','Unbind first: ') + used.map(b => b.id).join(', '))
  props.page.overlays = props.page.overlays.filter(o => o.id !== id)
}
function bind(block:Block,index:number,target:string) {
  const actions = block.interactions ?? []
  if (!target) actions.splice(index,1)
  else {
    const params:Record<string,string> = {}
    const route = props.project.routes[target.slice(6)] ?? ''
    for (const match of route.matchAll(/:(\w+)/g)) params[match[1]!] = 'row.' + match[1]
    actions[index] = {trigger:'click',target,
      ...(actions[index]?.feedback?{feedback:actions[index].feedback}:{}),
      ...(Object.keys(params).length ? {params} : {})}
  }
  if (actions.length) block.interactions = actions
  else delete block.interactions
}
function value(event:Event) {return (event.target as HTMLSelectElement).value}
</script>

<template>
  <section ref="panel" class="studio-panel">
    <div class="studio-line">
      <h2>{{ t('区块编排','Layout') }}</h2>
      <small v-if="!singleImport">{{t('拖动行或按','Drag a row or press')}} <kbd>Alt + ↑ / ↓</kbd></small>
    </div>
    <div v-if="singleImport" class="single-import" data-single-import>
      <strong>{{t('现有内容占用一个插槽','One slot holds the existing view')}}</strong>
      <RouterLink to="/review">{{t('页面批注 · 连接本地 Vite / Nuxt','Page review · Connect local Vite / Nuxt')}}</RouterLink>
      <button type="button" @click="locate('[data-design-current]')">{{t('项目设计方案 · 获取多区块建议','Project design proposal · Suggest sections')}}</button>
      <button type="button" @click="locate('[data-plan-pages]')">{{t('配方与规划新页 · 搭建骨架','Recipes & new pages · Build a layout')}}</button>
    </div>
    <section v-for="(rows,region) in page.regions" :key="page.id + ':' + region">
      <h3 v-if="Object.keys(page.regions).length>1">{{ region }} · {{ rows.length }}</h3>
      <ol class="studio-rows">
        <li v-for="(row,i) in rows" :key="row.blocks[0]!.id" draggable="true"
          @dragstart="drag = {region:String(region),id:row.blocks[0]!.id}"
          @dragend="drag = undefined" @dragover.prevent @drop.prevent="drop(String(region),rows,i)">
          <div class="studio-line" @focusin="active=row.blocks[0]!.id">
            <button type="button" :data-move="row.blocks[0]!.id" class="studio-handle"
              :aria-label="t('移动行 ','Move row ') + row.blocks[0]!.id"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              @click="move(String(region),rows,i,i+1 < rows.length ? i+1 : i-1)"
              @keydown.alt.up.prevent="move(String(region),rows,i,i-1)"
              @keydown.alt.down.prevent="move(String(region),rows,i,i+1)">⠿ {{ t('第 '+(i+1)+' 行','Row '+(i+1)) }}</button>
            <button type="button" :aria-label="t('上移 ','Move up ') + row.blocks[0]!.id"
              :disabled="!i" @click="move(String(region),rows,i,i-1)">↑</button>
            <button type="button" :aria-label="t('下移 ','Move down ') + row.blocks[0]!.id"
              :disabled="i === rows.length-1" @click="move(String(region),rows,i,i+1)">↓</button>
          </div>
          <UiToolbar class="grids" :label="t('栅格 ','Grid ') + row.blocks[0]!.id">
            <button v-for="grid in grids" :key="grid" type="button" :data-grid-choice="grid"
              :aria-label="t('分栏 ','Columns ')+grid" :aria-pressed="row.grid===grid"
              :disabled="grid.split('+').length > rows.slice(i).flatMap(r => r.blocks).length"
              @focus="active=row.blocks[0]!.id" @click="row.grid!==grid && pack(rows,i,grid)">
              <span aria-hidden="true"><i v-for="(n,j) in grid.split('+')" :key="grid+'-'+j" :style="{flex:n}"/></span>
              {{grid}}
            </button>
          </UiToolbar>
          <details v-for="block in row.blocks" :key="block.id" :data-edit-block="block.id"
            :class="{selected:active===block.id}" @focusin="active=block.id">
            <summary @click="active=block.id">{{ block.id }} · {{ block.component ?? t('命名槽','Named slot') }} · {{ block.span }}/12 <code v-if="block.icon">{{block.icon}}</code></summary>
            <button v-if="block.icon" type="button" @click="delete block.icon">{{t('移除区块图标','Remove section icon')}}</button>
            <div v-for="(action,n) in block.interactions" :key="block.id+'-'+n" class="studio-line">
              <label>{{ t('触发目标','Target') }}
                <select :value="action.target" @change="bind(block,n,value($event))">
                  <option value="">{{ t('解除绑定','Remove action') }}</option>
                  <option v-for="target in targets" :key="target">{{ target }}</option>
                </select>
              </label>
              <label v-for="(_,key) in action.params" :key="action.target + ':' + key">{{ key }}
                <input v-if="action.params" v-model="action.params[key]" maxlength="96">
              </label>
            </div>
            <div class="studio-line">
              <button type="button" :disabled="!targets.length || (block.interactions?.length ?? 0) >= 3"
                @click="bind(block,block.interactions?.length ?? 0, targets[0]!)">{{ t('添加动作','Add action') }}</button>
              <button type="button" :disabled="!planning || (rows.length===1 && row.blocks.length===1)"
                @click="removeBlock(rows,row,block)">{{ t('删除区块','Delete block') }}</button>
            </div>
          </details>
        </li>
      </ol>
    </section>
    <small v-if="!planning">{{t('增删已有页面的插槽需同步修改业务视图。','Adding or removing slots on an existing page requires updating its view.')}}</small>
    <div class="studio-line">
      <button type="button" data-add-slot :disabled="!planning" @click="insert('slot')">{{ t('添加命名槽','Add named slot') }}</button>
      <select v-if="project.library.components.length" v-model="selection" :aria-label="t('选择组件','Choose component')">
        <option value="" disabled>{{t('选择组件','Choose component')}}</option>
        <option v-for="c in project.library.components" :key="c.id" :value="c.id">{{ c.title[lang] }}</option>
      </select>
      <small v-else>{{t('暂无可插入的项目组件。命名槽需在业务视图中绑定。','No project components available. Bind named slots in the view.')}}</small>
      <button type="button" data-add-component :disabled="!planning || !selected" @click="insert('component')">{{ t('插入组件','Insert component') }}</button>
    </div>
    <h3>{{ t('浮层','Overlays') }}</h3>
    <div v-for="overlay in page.overlays" :key="overlay.id" class="studio-line">
      <code>{{ overlay.id }}</code>
      <button type="button" :disabled="!planning" @click="removeOverlay(overlay.id)">{{ t('移除','Remove') }}</button>
    </div>
    <button type="button" data-add-overlay :disabled="!planning" @click="insert('overlay')">{{ t('添加浮层槽','Add overlay slot') }}</button>
  </section>
</template>

<style scoped>
kbd {white-space:nowrap}
.studio-rows {margin:0}
.studio-rows li {display:grid; grid-template-columns:minmax(0,1fr); gap:.4rem; padding:.55rem; container-type:inline-size}
.studio-rows .grids button {font-size:var(--ui-caption); padding:.25rem; min-inline-size:2.5rem; flex:1 0 auto}
@container (max-width:24rem) {
  .studio-rows .grids button {flex-basis:20%}
}
.grids span {display:flex; gap:2px; margin:auto; max-inline-size:3rem}
.grids i {height:.7rem; border:1px solid; border-radius:2px; background:color-mix(in oklab,currentColor 20%,transparent)}
.grids button[aria-pressed=true] {color:var(--ui-brand); background:var(--ui-brand-subtle); border-color:currentColor}
.grids button:disabled i {border-style:dashed; background:transparent}
.selected > summary {color:var(--ui-brand); font-weight:600; text-decoration:underline}
[data-edit-block] {scroll-margin-block:calc(var(--bar-height) + .5rem) 1rem}
.single-import {display:grid; gap:.4rem; font-size:.875rem}
.single-import :is(a,button) {text-align:start; padding:.5rem .7rem; background:var(--ui-bg-surface); border:1px solid var(--ui-border-subtle); border-radius:var(--ui-control-radius)}
</style>
