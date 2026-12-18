<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, ref, watch } from 'vue'
import { UiBadge, UiButton, UiDialog } from '@ui-manager/components'
import { catalog } from '../components/references'
import { requestedPaletteSeeds, type PaletteSeeds } from '../host'
import { lang, t } from '../preferences'
import type { StudioBridge } from './bridge'
import { paletteSeeds, unique, type DocumentState, type Draft, type Library } from './model'
import type { useStudioTask } from './useStudioTask'

type Palette = Library['palettes'][number]
type Preview = {palette:Palette;scale:[number,string][];wcagVerified:boolean}
const props=defineProps<{
  project:DocumentState; draft:Draft; call:StudioBridge; busy:boolean; run:ReturnType<typeof useStudioTask>['run']
}>()
const emit=defineEmits<{saved:[];requested:[]}>()
const sources=catalog.entries.filter(entry=>entry.palette)
const roles={primary:'主色',secondary:'辅色',cta:'行动色',background:'背景',text:'文字'}
const modes=['light','dark'] as const
const modeLabel=(mode:typeof modes[number])=>mode==='light'?t('浅色','Light'):t('深色','Dark')
const open=ref(false)
const source=ref(sources[0]!)
const seeds=ref<PaletteSeeds>(paletteSeeds(source.value))
const id=ref('')
let nextKey=0
const rowInputs=ref<HTMLInputElement[]>([])
const rows=ref<{key:number;name:string;light:string;dark:string}[]>([])
const preview=ref<Preview>()
const themes=computed(()=>{
  const colors=preview.value?.palette.modes
  return colors ? modes.map(mode=>[mode,colors[mode]] as const) : []
})
const error=ref('')
const names=computed(()=>Object.values(props.project.library).flatMap(items=>items.map(item=>item.id)))
function choose() {
  const slug=source.value.title.en.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')
  id.value=unique('local-'+slug,names.value)
  seeds.value=paletteSeeds(source.value)
}
function requested() {
  const request=requestedPaletteSeeds.value
  if (!request || props.project.readOnly) return
  requestedPaletteSeeds.value=undefined
  emit('requested')
  const {name,...colors}=request
  source.value=sources.find(entry=>entry.title.en===name) ?? sources[0]!
  choose()
  seeds.value=colors
  rows.value=[]
  open.value=true
}
choose()
onMounted(requested)
onActivated(requested)
onDeactivated(()=>{open.value=false})

const hex=(value:string)=>/^#[a-f0-9]{6}$/i.test(value)
const reserved=new Set(['font','mono','body','leading','heading','caption','gap',
  'bg-canvas','bg-surface','bg-elevated','bg-subtle','text-primary','text-secondary','text-muted','text-inverse',
  'border-default','border-subtle','border-strong','brand','brand-hover','brand-subtle','success','success-subtle',
  'warning','warning-subtle','danger','danger-subtle','info','info-subtle'])
const invalid=computed(()=>{
  if (!/^local-[a-z][a-z0-9-]{0,73}$/.test(id.value))
    return t('ID 须以 local- 和小写字母开头，仅可用小写字母、数字和连字符。','Start with local- and a lowercase letter. Use lowercase letters, digits and hyphens.')
  if (names.value.includes(id.value)) return t('此 ID 已存在，请另取名称。','ID already exists. Choose a new name.')
  if (!Object.values(seeds.value).every(hex) || rows.value.some(row=>!hex(row.light)||!hex(row.dark)))
    return t('请输入六位色值，如 #2563EB。','Enter a six-digit hex color such as #2563EB.')
  const keys=rows.value.map(row=>row.name)
  if (new Set(keys).size!==keys.length) return t('色槽名称不能重复。','Use unique role names.')
  if (keys.some(key=>!/^[a-z][a-z0-9-]{0,31}$/.test(key)))
    return t('色槽名须以小写字母开头，限 32 个小写字母、数字或连字符。','Start with a lowercase letter. Use up to 32 lowercase letters, digits or hyphens.')
  if (keys.some(key=>reserved.has(key)||key.startsWith('spring-')))
    return t('色槽名称已保留，请改名。','Reserved role name. Choose another.')
})
function extras(mode:typeof modes[number]) {
  return Object.fromEntries(rows.value.map(row=>[row.name,row[mode]]))
}
const payload=computed(()=>({
  id:id.value, title:id.value, seeds:{...seeds.value}, extras:{light:extras('light'),dark:extras('dark')},
}))
watch([open,payload,invalid],([visible,input,problem],_,cleanup)=>{
  preview.value=undefined
  error.value=''
  if (!visible || problem) return
  let active=true
  const timer=setTimeout(async()=>{
    try {
      const result=await props.call('studio synthesize',input) as Preview
      if (active) preview.value=result
    } catch {
      if (active) error.value=t('无法合成，请检查色值和色槽名称。','Could not synthesize. Check colors and role names.')
    }
  },160)
  cleanup(()=>{active=false;clearTimeout(timer)})
})

async function add() {
  if (rows.value.length===16) return
  const name=unique('accent',rows.value.map(row=>row.name))
  rows.value.push({key:nextKey++,name,light:seeds.value.cta,dark:seeds.value.secondary})
  await nextTick()
  rowInputs.value.at(-1)?.select()
}
function save() {
  if (!preview.value?.wcagVerified || invalid.value || props.project.readOnly) return
  const input=payload.value
  error.value=''
  return props.run(async()=>{
    try {
      const result=await props.call('studio save',{base:props.project.revision,kind:'palette',...input}) as {id:string;palette:Palette}
      props.project.library.palettes.push(result.palette)
      props.draft.palette=result.id
      open.value=false
      id.value=unique(input.id,names.value)
      emit('saved')
    } catch (reason) {
      error.value=/CANCELLED|operation cancelled/i.test(String(reason))
        ? t('已取消保存，草稿未修改。','Save cancelled. Draft unchanged.')
        : t('保存失败，请确认 ID 未被使用且项目未改变。','Save failed. Check for a duplicate ID or project changes.')
    }
  })
}
</script>

<template>
  <UiButton variant="secondary" :disabled="busy || project.readOnly" aria-haspopup="dialog" @click="open=true">
    {{ t('OKLCH 配色合成','OKLCH palette') }}
  </UiButton>
  <UiDialog v-model:open="open" class="workshop" :title="t('OKLCH 双主题配色','OKLCH Light & Dark')" :close-label="t('关闭','Close')">
    <div v-if="open" class="columns">
      <fieldset :disabled="busy">
        <label>{{ t('种子来源','Seed palette') }} · UI UX Pro Max
          <select v-model="source" @change="choose">
            <option v-for="item in sources" :key="item.id" :value="item">{{ item.title[lang] }}</option>
          </select>
        </label>
        <label>{{ t('本地配色 ID','Local palette ID') }}
          <input v-model.trim="id" maxlength="80" placeholder="local-brand">
        </label>
        <div v-for="(label,key) in roles" :key="label" class="seed">
          <span>{{ lang==='zh'?label:key==='cta'?'CTA':key }}</span>
          <input type="color" :value="hex(seeds[key])?seeds[key]:'#000000'" :aria-label="t(label,key)"
            @input="seeds[key]=($event.target as HTMLInputElement).value">
          <input v-model.trim="seeds[key]" :aria-label="t(label,key)+' Hex'" :aria-invalid="!hex(seeds[key])" placeholder="#RRGGBB">
        </div>
        <div class="extra" v-for="(row,i) in rows" :key="row.key">
          <div class="line">
            <input ref="rowInputs" v-model.trim="row.name" maxlength="32" :aria-label="t('色槽名','Role name')+' '+(i+1)">
            <UiButton variant="quiet" :aria-label="t('移除','Remove')+' '+row.name" @click="rows.splice(i,1)">{{ t('移除','Remove') }}</UiButton>
          </div>
          <div class="pair">
            <label v-for="mode in modes" :key="mode">{{ modeLabel(mode) }}
              <input v-model.trim="row[mode]" :aria-invalid="!hex(row[mode])" placeholder="#RRGGBB">
            </label>
          </div>
        </div>
        <UiButton variant="secondary" :disabled="rows.length>=16" @click="add">
          {{ t('添加扩展色槽','Add extra role') }} · {{ rows.length }}/16
        </UiButton>
      </fieldset>
      <section v-if="preview" class="result">
        <div class="line">
          <strong>{{ t('主色色阶','Primary scale') }}</strong>
          <UiBadge :tone="preview.wcagVerified?'success':'danger'">{{ preview.wcagVerified?'WCAG AA ≥ 4.5':t('未通过','Failed') }}</UiBadge>
        </div>
        <div class="scale">
          <div v-for="[step,color] in preview.scale" :key="step">
            <span>{{ step }}</span><i :style="{background:color}"></i><code>{{ color }}</code>
          </div>
        </div>
        <div class="pair">
          <article v-for="[mode,colors] in themes" :key="mode"
            :style="{background:colors['bg-surface'],color:colors['text-primary']}">
            <strong>{{ modeLabel(mode) }}</strong>
            <span :style="{background:colors.brand,color:colors['text-inverse']}">{{ t('主操作','Primary') }}</span>
            <div v-for="[name,color] in Object.entries(preview.palette.extras?.[mode] ?? {})" :key="name">
              <i :style="{background:color}"></i>{{ name }} <code>{{ color }}</code>
            </div>
          </article>
        </div>
        <small>{{ t('AA 校验覆盖核心文字配对，扩展色需自行核对。','AA checks cover core text pairs. Check extra colors separately.') }}</small>
      </section>
      <p v-else-if="!invalid && !error" role="status">{{ t('正在合成…','Synthesizing…') }}</p>
    </div>
    <template #footer>
      <p v-if="invalid || error" role="alert">{{ invalid || error }}</p>
      <UiButton :disabled="busy || !preview?.wcagVerified || !!invalid" @click="save">{{ t('保存并选入草稿','Save & Apply to Draft') }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
dialog.workshop { inline-size:min(52rem,100% - 2rem); container-type:inline-size }
.columns,fieldset,.extra,.pair,.result,article { display:grid; gap:.65rem; min-width:0; align-content:start }
.columns { gap:1.5rem }
fieldset { border:0; margin:0; padding:0 }
input,select { width:100% }
input[type=color] { padding:.14rem; cursor:pointer }
input[aria-invalid=true] { border-color:var(--ui-danger) }
.seed,.scale div { display:grid; grid-template-columns:6rem 2.5rem minmax(0,1fr); gap:.5rem; align-items:center; font-size:.84rem }
.seed span { text-transform:capitalize }
.extra { border-top:1px solid var(--rule); padding-top:.6rem }
.line { display:flex; align-items:center; gap:.5rem; justify-content:space-between; flex-wrap:wrap }
.line input { flex:1 1 6rem }
.pair { grid-template-columns:repeat(2,minmax(0,1fr)) }
.scale div { grid-template-columns:2rem 1fr 4.75rem; font:var(--small) var(--ui-mono); padding:.12rem 0 }
i { display:block; height:1.15rem; border-radius:.25rem; box-shadow:inset 0 0 0 1px var(--rule) }
article { padding:.7rem; border:1px solid var(--rule); border-radius:var(--ui-control-radius); font-size:.82rem; overflow-wrap:anywhere }
article span { padding:.4rem; border-radius:var(--ui-control-radius); text-align:center }
article i { margin-bottom:.3rem }
small { color:var(--ui-text-secondary) }
@container (min-width:38rem) {
  .columns { grid-template-columns:minmax(0,1fr) minmax(0,1.1fr); min-block-size:26rem }
  .result { position:sticky; top:0 }
}
</style>
