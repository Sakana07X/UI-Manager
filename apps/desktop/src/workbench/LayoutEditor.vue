<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { UiButton, UiCard, UiToolbar } from '@ui-manager/components'
import { useStudioLanguage } from './language'
import { blockTitle, grids, pack, slots, unique, type Block, type DocumentState, type Draft, type Page, type Row } from './model'

const {lang,t}=useStudioLanguage()
const props=defineProps<{project:DocumentState; draft:Draft; page:Page; busy:boolean}>()
const emit=defineEmits<{status:[value:string];select:[id:string]}>()
const active=defineModel<string>('active',{required:true})
const planning=computed(()=>!props.project.draft.pages.some(p=>p.id===props.page.id))
const selection=ref('')
const selected=computed(()=>props.project.library.components.find(item=>item.id===selection.value))
const drag=ref<{region:string;id:string}>()
const panel=ref<HTMLElement>()
const position=computed(()=>{
  for(const rows of Object.values(props.page.regions)) {
    const index=rows.findIndex(row=>row.blocks.some(b=>b.id===active.value))
    if(index>=0)return {rows,index,row:rows[index]!}
  }
})
const block=computed(()=>position.value?.row.blocks.find(b=>b.id===active.value))
const overlay=computed(()=>props.page.overlays.find(item=>item.id===active.value))
const choices=computed(()=>grids.filter(grid=>grid.split('+').length===position.value?.row.blocks.length))
const title=(item:Pick<Block,'id'|'component'|'label'>)=>blockTitle(item,props.project.slotSummaries?.[props.page.id]?.slots[item.id])
const invalid=ref(false)
watch(block,()=>{invalid.value=false})
function rename(event:Event) {
  const input=event.target as HTMLInputElement
  const item=block.value
  if(!item || (event as InputEvent).isComposing)return
  const text=input.value
  invalid.value=[...text].length>80 || /[<>{}\p{Cc}]/u.test(text)
  if(invalid.value)input.value=item.label ?? ''
  else if(text.trim())item.label=text
  else {
    delete item.label
    input.value=''
  }
}
const targets = computed(() => [
  ...props.page.overlays.map(o => 'overlay:' + o.id),
  ...props.draft.pages.filter(p => p.id !== props.page.id).map(p => 'route:' + p.id),
])
function move(rows:Row[], from:number, to:number) {
  if (props.busy || props.project.readOnly || to < 0 || to >= rows.length || from < 0 || to === from) return
  const item = rows.splice(from,1)[0]!
  rows.splice(to,0,item)
  const name = item.blocks[0]!.id
  if(!item.blocks.some(b=>b.id===active.value))active.value=name
  nextTick(() => {
    const handle = Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('[data-move]') ?? [])
      .find(b => b.dataset.move === name)
    handle?.focus({preventScroll:true})
    handle?.scrollIntoView({block:'nearest'})
    emit('status', title(item.blocks[0]!) + ' · ' + (to+1) + ' / ' + rows.length)
  })
}
function drop(region:string,rows:Row[],to:number) {
  if (drag.value?.region === region) move(rows,rows.findIndex(row => row.blocks[0]?.id === drag.value?.id),to)
  drag.value = undefined
}
function insert(kind:'component'|'slot'|'overlay') {
  const page = props.page
  if(!planning.value)return
  const component=kind==='component'?selected.value?.id:undefined
  if(kind==='component' && !component)return
  const id = unique(kind==='overlay'?'overlay':'slot', [...slots(page),...page.overlays].map(b=>b.id))
  if(kind==='overlay')page.overlays.push({id})
  else {
    const rows = page.regions.main ?? Object.values(page.regions)[0]
    if(!rows)return
    rows.push({grid:'12',blocks:[{id,span:12,...(component?{component}:{})}]})
  }
  emit('select',id)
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
  if(active.value===id)active.value=''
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
</script>

<template>
  <UiCard class="studio-panel editor">
    <div ref="panel">
      <h2 v-if="block || overlay" tabindex="-1" data-inspected-block :data-edit-block="active">
        {{block ? title(block) : t('浮层','Overlay')+' · '+title(overlay!)}}
      </h2>
      <template v-else>
        <h2>{{t('当前区块','Current block')}}</h2>
        <p>{{t('在左侧大纲或中间画布点选区块，即可调整排版与名称。','Select a block in the outline or canvas to edit its name and layout.')}}</p>
      </template>
      <fieldset :disabled="busy || project.readOnly" :aria-label="t('区块属性与行布局','Block properties and row layout')">
        <template v-if="block && position">
          <label>{{t('可读名称','Display name')}}
            <input :key="active" data-block-label :value="block.label" :placeholder="title(block)"
              :aria-invalid="invalid" :aria-describedby="invalid?'block-label-error':undefined"
              @input="rename" @compositionend="rename">
          </label>
          <small v-if="invalid" id="block-label-error" role="alert">{{t('限 80 个字符，不可含尖括号、花括号或控制字符。','Use up to 80 characters without angle brackets, braces or control characters.')}}</small>
          <strong>{{t('第 '+(position.index+1)+' 行 · 列宽','Row '+(position.index+1)+' · Columns')}}</strong>
          <UiToolbar class="grids" :label="t('列宽','Columns')" :aria-describedby="position.row.columns?'custom-columns-hint':undefined">
            <button v-for="grid in choices" :key="grid" type="button" :data-grid-choice="grid"
              :aria-pressed="position.row.grid===grid" @click="pack(position.row,grid)">
              <span aria-hidden="true"><i v-for="(n,j) in grid.split('+')" :key="grid+'-'+j" :style="{flex:n}"/></span>
              {{grid==='12'?t('整行','Full width'):grid}}
            </button>
          </UiToolbar>
          <small v-if="position.row.columns" id="custom-columns-hint">{{t('当前行使用自定义列宽。切换后将改用标准比例，切回原栅格也不会恢复自定义列宽。','This row uses custom widths. Changing the grid replaces them with standard proportions, even if you switch back.')}}</small>
          <div class="studio-line">
            <UiButton variant="secondary" :disabled="!position.index" @click="move(position.rows,position.index,position.index-1)">{{t('上移本行','Move row up')}}</UiButton>
            <UiButton variant="secondary" :disabled="position.index===position.rows.length-1" @click="move(position.rows,position.index,position.index+1)">{{t('下移本行','Move row down')}}</UiButton>
          </div>
          <button v-if="planning" type="button" :disabled="position.rows.length===1 && position.row.blocks.length===1"
            @click="removeBlock(position.rows,position.row,block)">{{t('移除区块','Remove block')}}</button>
        </template>
        <button v-if="overlay && planning" type="button" @click="removeOverlay(overlay.id)">{{t('移除浮层','Remove overlay')}}</button>
        <details v-if="block || overlay" :key="active" data-developer>
          <summary>{{t('开发者详情','Developer details')}}</summary>
          <p><code>#{{active}}</code> · {{block?.component ?? overlay?.component ?? (block?t('命名槽','Named slot'):t('浮层槽','Overlay slot'))}}</p>
          <slot name="developer-details"/>
          <template v-if="block">
            <div class="studio-line" v-if="block.icon">
              <code>{{block.icon}}</code>
              <button type="button" @click="delete block.icon">{{t('移除图标','Remove icon')}}</button>
            </div>
            <div v-for="(action,n) in block.interactions" :key="block.id+'-'+n" class="studio-line">
              <label>{{t('触发目标','Target')}}
                <select :value="action.target" @change="bind(block,n,($event.target as HTMLSelectElement).value)">
                  <option value="">{{t('解除绑定','Remove action')}}</option>
                  <option v-for="target in targets" :key="target">{{target}}</option>
                </select>
              </label>
              <label v-for="(_,key) in action.params" :key="action.target+':'+key">{{key}}
                <input v-if="action.params" v-model="action.params[key]" maxlength="96">
              </label>
            </div>
            <button type="button" :disabled="!targets.length || (block.interactions?.length ?? 0)>=3"
              @click="bind(block,block.interactions?.length ?? 0,targets[0]!)">{{t('添加动作','Add action')}}</button>
          </template>
          <p v-for="item in page.overlays" :key="item.id">{{t('浮层槽','Overlay slot')}} · <code>{{item.id}}</code></p>
        </details>
        <strong>{{t('页面行序','Page rows')}}</strong>
        <small>{{t('拖动行或选中行后按','Drag a row or focus it and press')}} <kbd>Alt + ↑ / ↓</kbd></small>
        <ol v-for="(rows,region) in page.regions" :key="page.id+':'+region" class="studio-rows">
          <li v-for="(row,i) in rows" :key="row.blocks[0]!.id" draggable="true"
            @dragstart="drag={region:String(region),id:row.blocks[0]!.id}"
            @dragend="drag=undefined" @dragover.prevent @drop.prevent="drop(String(region),rows,i)">
            <button type="button" :data-move="row.blocks[0]!.id" class="studio-handle" :aria-pressed="position?.row===row"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" @click="emit('select',row.blocks[0]!.id)"
              @keydown.alt.up.prevent="move(rows,i,i-1)" @keydown.alt.down.prevent="move(rows,i,i+1)">
              <span aria-hidden="true">⠿</span> {{i+1}} · {{row.blocks.map(title).join(' / ')}}
            </button>
          </li>
        </ol>
        <small v-if="!planning">{{t('增删已有页面的插槽需同步修改业务视图。','Changing slots on an existing page also requires updating its view.')}}</small>
        <div v-else class="studio-line">
          <button type="button" data-add-slot @click="insert('slot')">{{t('添加区块','Add block')}}</button>
          <button type="button" data-add-overlay @click="insert('overlay')">{{t('添加浮层','Add overlay')}}</button>
          <select v-if="project.library.components.length" v-model="selection" :aria-label="t('选择组件','Choose component')">
            <option value="" disabled>{{t('选择组件','Choose component')}}</option>
            <option v-for="c in project.library.components" :key="c.id" :value="c.id">{{c.title[lang]}}</option>
          </select>
          <button type="button" data-add-component :disabled="!selected" @click="insert('component')">{{t('插入组件','Insert component')}}</button>
        </div>
      </fieldset>
    </div>
  </UiCard>
</template>

<style scoped>
.editor {font-size:.875rem;overflow-wrap:anywhere}
fieldset,label {display:grid;grid-template-columns:minmax(0,1fr);gap:.625rem;min-inline-size:0;padding:0;margin:0;border:0}
label {gap:.3rem}
h2 {margin:0 0 .75rem}
[data-inspected-block],.studio-rows button[aria-pressed=true] {color:var(--ui-brand)}
p,small {color:var(--ui-text-secondary);line-height:1.55}
details {padding-block:.625rem;border-block:1px solid var(--rule)}
.studio-rows {margin:0}
.studio-rows button[aria-pressed=true] {background:var(--ui-brand-subtle);border-color:currentColor}
.grids button {font-size:var(--ui-caption);padding:.35rem;flex:1 0 3rem}
.grids span {display:flex;gap:2px;margin:auto;max-inline-size:3rem}
.grids i {height:.65rem;border:1px solid;border-radius:2px;background:color-mix(in oklab,currentColor 20%,transparent)}
.grids button[aria-pressed=true] {color:var(--ui-brand);background:var(--ui-brand-subtle);border-color:currentColor}
</style>
