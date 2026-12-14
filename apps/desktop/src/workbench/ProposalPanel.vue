<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { bound, designGoals, project, requestedScenario } from '../host'
import { lang, t } from '../preferences'
import type { Page, Row, DraftEvidence } from './model'
import { catalog, byId, sources, type Timing, type Geometry } from '../components/references'
import SourcePattern from '../components/SourcePattern.vue'

type Evidence = {id:string; ref:string; title:string; source:string; sourceKey:string; url:string; category:string; applies:string; avoid:string; license:string}
type Complement = {
  id:string; kind:string; source:string; sourceKey:string; url:string; ref:string; license:string
  title:string; when:string; recommendation:string; counterexample:string
  sections?:string[]; timing?:Timing; geometry?:Geometry[]
}
type Proposal = {
  revision:string; pageId:string; status:'ready'|'needs-input'; scenario:string; scenarioId:string; layout:string
  style:string; color:string; typography:string; interaction:string; applicability:string
  tradeoffs:string[]; risks:string[]; constraints:string[]; missing:string[]; conflicts:string[]; dependencies:string[]
  responsive:{desktop:string;tablet:string;mobile:string}
  upstreamEvidence:Evidence[]; patch:null|{region:'main';rows:Row[]}
  candidates?:Proposal[]; previewable?:boolean; impact?:string; complements?:Complement[]
  page?:Page|null; route?:string; view?:string; requiresBinding?:boolean
  layoutNote?:string
  layoutOption?:{id:string;rows:Row[];responsive:Proposal['responsive'];dependencies:string[]}
}
const props = defineProps<{page:Page; base:string; blocked:boolean}>()
const emit=defineEmits<{accept:[value:{revision:string; pageId:string; evidence:DraftEvidence; page?:Page; rows?:Row[]}]}>()
const fresh=ref(false)
const name=ref('')
const id=ref('')
const newBrief=ref('')
// Explicit library / picker choices belong to this page's planning session.
// A candidate inspected for one brief must not become the other mode's input.
const sourceScenario=ref('')
const inspectedScenario=ref('')
const scenario=computed({
  get:()=>inspectedScenario.value || sourceScenario.value,
  set:(id:string)=>{ inspectedScenario.value=''; sourceScenario.value=id },
})
const priority=ref('')
const busy=ref(false)
const failure=ref('')
const result=ref<Proposal>()
const output=ref<HTMLElement>()
const scenarios=catalog.entries.filter(item=>item.kind==='scenario')
const layoutId=ref('')
const layouts=computed(()=>catalog.entries.filter(item=>item.kind==='layout' && item.sections?.length &&
  item.appliesTo?.includes(scenario.value)))
watch(scenario,()=>{layoutId.value=''}, {flush:'sync'})
function importScenario(){
  const source=requestedScenario.value
  if(props.blocked || !source)return
  requestedScenario.value=undefined
  if(!scenarios.some(item=>item.id===source.id))return
  invalidate()
  fresh.value=false
  priority.value=''
  scenario.value=source.id
  layoutId.value=source.layoutId??''
}
onMounted(importScenario)
watch(()=>props.blocked,importScenario,{flush:'post'})
onActivated(()=>void nextTick(importScenario))
const rows=computed(()=>props.page.regions.main??[])
const blocks=computed(()=>rows.value.flatMap(row=>row.blocks))
const title=computed(()=>name.value.trim())
const goal=computed({
  get:()=>fresh.value?newBrief.value:designGoals.value[props.page.id]??'',
  set:(value:string)=>{if(fresh.value)newBrief.value=value;else designGoals.value[props.page.id]=value},
})
const bytes=(s:string)=>new TextEncoder().encode(s).length
const validId=computed(()=>/^[a-z][a-z0-9-]{0,63}$/.test(id.value) && !id.value.endsWith('-') &&
  id.value!=='app-shell' && !project.value?.pages.some(p=>p.id===id.value))
const validTitle=computed(()=>!!title.value && !/[<>{}\p{Cc}]/u.test(title.value) && bytes(title.value)<=200)
const plainGoal=computed(()=>goal.value.trim().replace(/\s+/g," "))
const valid=computed(()=>!props.blocked && !busy.value && plainGoal.value && bytes(plainGoal.value)<=1024 &&
  (!layoutId.value || (!priority.value && layouts.value.some(item=>item.id===layoutId.value))) &&
  (!fresh.value || (validId.value && validTitle.value)))
const pageId=computed(()=>fresh.value?id.value:props.page.id)
const alternatives=computed(()=>result.value?.candidates ?? [])
const choices=computed(()=>alternatives.value.length ? alternatives.value :
  result.value?.status==='ready'?[result.value]:[])
const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
const prefersReduced=ref(reduced.matches)
function motionPref(){prefersReduced.value=reduced.matches}
onMounted(()=>reduced.addEventListener('change',motionPref))
onUnmounted(()=>reduced.removeEventListener('change',motionPref))

// Checking a citation never selects a structure. Only the layout picker below
// can substitute a reviewed arrangement in the local draft.
const useLayout=ref(false)
// Display translations for generated role IDs, not new source entries.
// Preserve actual slot names for existing pages and in the review.
const roleNames:Record<string,string>={
  'conversion-optimized':'转化入口',cta:'行动按钮','data-dense':'密集数据总览','data-dense-dashboard':'高密度数据面板',
  demo:'演示',direct:'直接呈现',directory:'目录',documentation:'文档','documentation-landing':'文档入口',
  'drill-down':'向下钻取','enterprise-gateway':'企业门户',faq:'常见问题','feature-rich':'功能展示',
  'feature-rich-showcase':'产品功能展示',features:'功能介绍',hero:'首屏主视觉','interactive-demo':'交互演示',
  marketplace:'市场',minimal:'简洁呈现','product-demo':'产品演示','real-time':'实时状态','storytelling-driven':'叙事展示',trust:'可信凭据',
}
function slotName(key:string){
  if(!fresh.value)return key
  return lang.value==='zh'?roleNames[key]??key:key.replaceAll('-',' ')
}
const variant=computed(()=>{
  const v=result.value, option=v?.layoutOption
  if(!v || !option || v.status!=='ready')return
  const item=v.complements?.find(entry=>entry.id===option.id && entry.kind==='layout')
  const ref=byId.get(option.id)
  if(!item || !linked(v,item) || !ref?.sections || !Array.isArray(option.rows))return
  const keys=ref.geometry?.map(cell=>cell.key) ??
    ref.sections.map(part=>part.en.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-'))
  const slots=option.rows.flatMap(row=>row.blocks.map(b=>b.id))
  if(!keys.length || keys.length!==slots.length || !keys.every((key,i)=>slots[i]===key))return
  const impact=ref.geometry
    ? t('原图的趋势跨两行，本项目不支持跨行。改为趋势独占一行、四项指标两两并排、近期动态在末行；手机按顺序堆叠。','The source trend spans two rows. This grid cannot span rows, so the trend sits above two metric pairs and activity. On phones all six stack.')
    : t('沿用来源的区块顺序，每行一个命名槽。名称不代表已实现的功能。','Use the source section order, one named slot per row. Slot names are not implemented features.')
  const labels=new Map(keys.map((key,i)=>[key,ref.sections?.[i]?.[lang.value]??key] as const))
  return {option,ref,impact,labels}
})
const projected=computed(()=>useLayout.value ? variant.value : undefined)
const attachedTo=(scenario:string,id:string)=>attached.value.includes(scenario+':'+id) ||
  (scenario===result.value?.scenarioId && projected.value?.ref.id===id)
const attached=ref<string[]>([])
const extras=computed(()=>choices.value.flatMap(option=>(option.complements??[]).map(item=>({
  scenario:option.scenario, id:option.scenarioId+':'+item.id, item,
  origin:sources.get(byId.get(item.id)?.sourceId??''),
}))))
function linked(v:Proposal, item:Complement){
  const known=byId.get(item.id)
  const origin=known&&sources.get(known.sourceId)
  return origin && known.appliesTo?.includes(v.scenarioId) && item.kind===known.kind &&
    item.source===known.sourceId && item.sourceKey===known.sourceKey && item.url===known.url && origin.ref===item.ref && origin.license===item.license
}
function proven(v:Proposal) {
  return scenarios.some(row=>row.id===v.scenarioId) &&
    v.upstreamEvidence.some(item=>item.id===v.scenarioId) &&
    (v.complements??[]).every(item=>linked(v,item)) &&
    v.upstreamEvidence.every(item=>{
      const known=byId.get(item.id)
      const origin=known && sources.get(known.sourceId)
      return known && origin && known.sourceKey===item.sourceKey && known.url===item.url &&
        item.source===known.sourceId && item.ref===origin.ref && item.license===origin.license
    })
}
async function selectOption(item:Proposal) {
  if(!valid.value || !alternatives.value.includes(item) || !proven(item))return
  const marked=attached.value.slice()
  inspectedScenario.value=item.scenarioId
  await request()
  if(result.value?.scenarioId===item.scenarioId){
    attached.value=extras.value.filter(entry=>marked.includes(entry.id)).map(entry=>entry.id)
  }
}
const copied=ref<'ok'|'manual'>()
const includeSources=ref(false)
// Only condense the two known passing verdicts. Keep failures and any
// unfamiliar wording verbatim. The full color pairs stay in the inspector.
function comparisonCheck(issue:string){
  const verdict=/^(?:上游强调色文字 \/ 强调底色：|Catalog on-accent \/ accent:) #[a-fA-F0-9]{6} \/ #[a-fA-F0-9]{6} = (\d+\.\d{2}):1 · (.+)$/.exec(issue)
  if(verdict && Number(verdict[1])>=4.5 &&
    (verdict[2]==='此配对达到普通文字 4.5:1；背景变化时重新核对。' ||
      verdict[2]==='This pair meets 4.5:1 for normal text. Recheck when the background changes.')){
    return t('更换背景后复核文字对比度。','Recheck text contrast if the background changes.')
  }
  return issue
}
const comparison=computed(()=>{
  const options=choices.value
  if(!options.length || !options.every(proven))return ''
  // Public source IDs and bounded assessment fields only. Never forward the
  // brief, project title, view paths, raw constraints or dependency metadata.
  const lines=[t('请比较适用性和代价。由我选择，勿改文件。','Compare fit and costs. Leave the choice to me. Do not edit files.')]
  const evidence=new Set<string>()
  const scenarios=new Set(options.map(v=>v.scenarioId))
  const checks=new Map<string,number[]>()
  for(const [i,v] of options.entries()){
    const item=byId.get(v.scenarioId)!
    const main=v.tradeoffs[0]
    const idea=main?.includes(v.layout)?main:[v.layout,main].filter(Boolean).join(' · ')
    lines.push((i+1)+'. '+item.id+' '+item.title[lang.value]+': '+idea)
    for(const claim of v.upstreamEvidence)evidence.add(claim.id)
    const unresolved=v.risks.filter(issue=>!v.upstreamEvidence.some(e=>e.avoid===issue))
    for(const issue of new Set([...v.missing,...unresolved,...v.conflicts.map(comparisonCheck)])){
      if(issue)checks.set(issue,[...(checks.get(issue)??[]),i+1])
    }
    for(const addon of v.complements??[]){
      if(!attachedTo(v.scenarioId,addon.id))continue
      const ref=byId.get(addon.id)!
      evidence.add(addon.id)
      lines.push('   + '+ref.title[lang.value]+': '+ref.recommendation[lang.value])
      if(ref.sections?.length)lines.push(ref.sections.map(part=>part[lang.value]).join(' → '))
      if(projected.value?.ref.id===ref.id)lines.push(t('选择此结构：','Selected structure: ')+projected.value.impact)
      if(ref.timing)lines.push([ref.timing.trigger,ref.timing.duration,ref.timing.easing].join(' · '))
      if(ref.kind==='motion')checks.set(t('动效可选，遵循项目与系统减少动态设置。','Motion is optional. Respect project and reduced-motion settings.'),[])
    }
  }
  if(checks.size)lines.push(t('需核对：','Check:'))
  for(const [issue,indexes] of checks){
    const label=indexes.length && indexes.length<options.length?'['+indexes.join(',')+'] ':''
    lines.push(label+issue)
  }
  const support=[...evidence].filter(id=>!scenarios.has(id))
  if(support.length)lines.push(t('依据：','Evidence: ')+support.join(', '))
  if(includeSources.value){
    lines.push('',t('完整出处：','Sources:'))
    for(const id of evidence){
      const ref=byId.get(id)!
      const source=sources.get(ref.sourceId)!
      lines.push([id,source.name,source.author,source.license,ref.sourceKey].join(' · '),ref.url)
      if(ref.palette)lines.push(ref.palette.sourceKey+' · '+ref.palette.url)
    }
  }
  return lines.join('\n')
})
watch([attached,includeSources,useLayout],resetCopied,{flush:'sync'})
function resetCopied(){copied.value=undefined}
async function copyComparison(){
  const run=generation
  const text=comparison.value
  if(!text || busy.value)return
  try {
    await navigator.clipboard.writeText(text)
    if(run===generation && text===comparison.value)copied.value='ok'
  }catch{if(run===generation && text===comparison.value)copied.value='manual'}
}
let generation=0
function invalidate(){
  generation++
  copied.value=undefined
  attached.value=[]
  useLayout.value=false
  requestedWidth.value=undefined
  includeSources.value=false
  result.value=undefined
  busy.value=false
  failure.value=''
}
watch(fresh,()=>{priority.value='';inspectedScenario.value=''}, {flush:'sync'})
watch([()=>props.page.id,()=>project.value?.id],()=>{priority.value='';scenario.value=''}, {flush:'sync'})
watch([goal,scenario,layoutId,priority,fresh,id,name,lang,()=>props.page.id,()=>props.base,()=>props.blocked,()=>project.value?.revision,()=>project.value?.id],invalidate,{flush:'sync'})
async function request(){
  if(!valid.value)return
  invalidate()
  const run=generation
  busy.value=true
  const payload={
    pageId:pageId.value, base:props.base, lang:lang.value, brief:plainGoal.value,
    ...(scenario.value?{scenario:scenario.value}:{}),
    ...(layoutId.value?{layoutId:layoutId.value}:{}),
    ...(fresh.value?{title:title.value}:priority.value?{priority:priority.value}:{}),
  }
  try{
    const data=fresh.value
      ? await bound<Proposal>('studio',{op:'studio propose',payload})
      : await bound<Proposal>('project_review',{op:'context',payload})
    if(run!==generation)return
    if(data.revision!==props.base || data.pageId!==pageId.value || !['ready','needs-input'].includes(data.status) ||
      (scenario.value && data.status==='ready' && data.scenarioId!==scenario.value) ||
      (data.status==='ready' && layoutId.value && (!data.complements?.some(item=>item.kind==='layout' && item.id===layoutId.value) ||
        (data.layoutOption && data.layoutOption.id!==layoutId.value))) ||
      (data.status==='ready' && !proven(data)) ||
      (data.candidates && !data.candidates.every(proven)))throw Error('STALE_REVISION')
    result.value=data
    await nextTick()
    if(run===generation){
      output.value?.focus({preventScroll:true})
      output.value?.scrollIntoView({block:'start'})
    }
  }catch(error){
    if(run===generation)failure.value=String(error).includes('STALE_REVISION')
      ?t('项目或来源版本已变化，请重新读取项目。','The project or source version changed. Reload the project.')
      :t('未能提炼方案。请核对需求、所选场景及页面标识，确认视图没有重名。','No proposal was returned. Check the brief, scenario and possible page or view conflicts.')
  }finally{if(run===generation)busy.value=false}
}
const facts=computed(()=>{
  const v=result.value
  if(!v)return []
  const shape=projected.value?.option??v
  return [
    [t('匹配场景','Matched scenario'),v.scenario],
    [t('上游方向','Source direction'),v.layout],
    [t('风格','Style'),v.style],
    [t('色彩','Color'),v.color],
    [t('排版','Typography'),v.typography],
    [t('交互','Interaction'),v.interaction],
    [t('桌面','Desktop'),shape.responsive?.desktop],
    [t('平板','Tablet'),shape.responsive?.tablet],
    [t('手机','Phone'),shape.responsive?.mobile],
    [t('取舍','Trade-offs'),v.tradeoffs.join('\n')],
    [t('项目约束','Constraints'),v.constraints.join('\n')],
    [t('保留依赖','Preserved dependencies'),shape.dependencies.join('\n')],
    [t('风险','Risks'),v.risks.join('\n')],
    [t('冲突','Conflicts'),v.conflicts.join('\n')],
  ].filter(([,value])=>value)
})
const order=(list:Row[])=>list.map(r=>r.blocks.map(b=>b.id).join(' + ')).join(' → ')
const baseRows=computed(()=>fresh.value?result.value?.page?.regions.main:rows.value)
const after=computed(()=>projected.value?.option.rows ?? (fresh.value?result.value?.page?.regions.main:result.value?.patch?.rows))
// Width is a display setting. Keep the selected proposal, evidence and rows
// unchanged, even when the window moves across a project breakpoint.
const windowWidth=ref(window.innerWidth)
const requestedWidth=ref<number>()
const previewWidth=computed({
  get:()=>requestedWidth.value ?? (windowWidth.value<640 ? 375 : windowWidth.value<1024 ? 768 : 1280),
  set:(width:number)=>{requestedWidth.value=width},
})
function onResize(){windowWidth.value=window.innerWidth}
onMounted(()=>window.addEventListener('resize',onResize))
onUnmounted(()=>window.removeEventListener('resize',onResize))
const screens=computed(()=>[
  {width:1280,name:t('桌面','Desktop')},
  {width:768,name:t('平板','Tablet')},
  {width:375,name:t('手机','Phone')},
])
// Layout projections admit only full-width and paired rows with default
// breakpoints. For those rows the compiler keeps pairs at 768, stacks at 375.
function previewLines(list:Row[]){
  return list.flatMap(row=>previewWidth.value===375 ? row.blocks.map(block=>[block]) : [row.blocks])
}
const displayedRows=computed(()=>previewLines(projected.value?.option.rows??baseRows.value??[]))
const canAdopt=computed(()=>{
  const v=result.value
  if(!v || props.blocked || busy.value || v.status!=='ready' || v.missing.length || !v.upstreamEvidence.length ||
    v.pageId!==pageId.value || v.revision!==props.base || !after.value?.length)return false
  if(useLayout.value && !projected.value)return false
  if(fresh.value)return v.page?.id===id.value && v.requiresBinding && !!v.view && !!v.route
  if(projected.value)return !priority.value && order(rows.value)!==order(after.value)
  return !!priority.value && v.patch?.region==='main' && order(rows.value)!==order(after.value)
})
function adopt(){
  const v=result.value
  if(!canAdopt.value || !v || !proven(v))return
  const citation=({id,ref}:Evidence|Complement)=>({id,ref})
  const evidence={
    pageId:v.pageId,
    basis:v.upstreamEvidence.map(citation),
    related:(v.complements??[]).filter(item=>attachedTo(v.scenarioId,item.id)).map(citation),
    ...(projected.value?{layoutId:projected.value.ref.id}:{}),
  }
  const main=after.value!
  emit('accept',{revision:v.revision,pageId:v.pageId,evidence,...(fresh.value?
    {page:{...v.page!,regions:{...v.page!.regions,main}}}:{rows:main})})
}
</script>

<template>
  <section class="proposal" data-proposal aria-labelledby="proposal-title">
    <div class="studio-line">
      <h2 id="proposal-title">{{t('项目设计方案','Project design proposal')}}</h2>
      <button type="button" :aria-pressed="!fresh" data-design-current @click="fresh=false">{{page.title}}</button>
      <button type="button" :aria-pressed="fresh" data-design-new @click="fresh=true">{{t('规划新页面','Plan a new page')}}</button>
    </div>
    <p v-if="blocked">{{t('请先同步或放弃当前草稿，再按已保存的项目提炼方案。','Review or discard draft changes before designing from the saved project.')}}</p>
    <form v-else @submit.prevent="request">
      <div v-if="fresh" class="pair">
        <label>{{t('新页面名称','Page title')}}<input v-model="name" required data-design-title maxlength="200"></label>
        <label>{{t('唯一页面 ID','Unique page ID')}}<input v-model.trim="id" required data-design-id maxlength="64"></label>
        <p v-if="name && !validTitle">{{t('名称须为纯文本，最多 200 字节。','Use plain text up to 200 bytes.')}}</p>
        <p v-if="id && !validId">{{t('请用未占用的小写字母开头 ID，可含数字和中间连字符。','Use an unused lowercase ID starting with a letter. Digits and internal hyphens are allowed.')}}</p>
      </div>
      <label>{{t('设计需求','Design brief')}}
        <textarea v-model="goal" required rows="2" maxlength="1024" data-design-brief :placeholder="t('谁在使用？需要先完成什么任务？','Who is this for? What do they need to do first?')"></textarea>
      </label>
      <p v-if="bytes(plainGoal)>1024" role="alert">{{t('需求超过 1024 字节，请精简。','Shorten the brief to 1,024 bytes.')}}</p>
      <div class="pair">
        <label>{{t('上游场景','Source scenario')}}
          <select v-model="scenario" data-design-scenario>
            <option value="">{{t('按需求匹配候选','Match options to the brief')}}</option>
            <option v-for="item in scenarios" :key="item.id" :value="item.id">{{item.title[lang]}}</option>
          </select>
        </label>
        <label v-if="layouts.length">{{t('对比上游结构','Structure to compare')}}
          <select v-model="layoutId" data-design-layout :disabled="!!priority" aria-describedby="layout-scope">
            <option value="">{{t('按需求匹配','Match to brief')}}</option>
            <option v-for="item in layouts" :key="item.id" :value="item.id">{{item.title[lang]}}</option>
          </select>
        </label>
        <label v-if="!fresh">{{t('优先展示的区块','Section to prioritize')}}
          <select v-model="priority" data-design-priority :disabled="!!layoutId" :aria-describedby="layouts.length?'layout-scope':undefined">
            <option value="">{{t('保持现有顺序','Keep current order')}}</option>
            <option v-for="block in blocks" :key="block.id" :value="block.id">{{block.id}}</option>
          </select>
        </label>
      </div>
      <small v-if="layouts.length" id="layout-scope">{{priority
          ? t('要比较指定结构，请先选择「保持现有顺序」。','Choose “Keep current order” to compare a specific structure.')
          : layoutId && !fresh
            ? t('只做比较，不自动采用。要指定优先区块，请先改为「按需求匹配」。','Comparison only. Choose “Match to brief” to prioritize a section instead.')
            : t('先比较，再由你决定是否采用。','Compare first, then decide whether to use the structure.') }}</small>
      <div class="studio-line">
        <UiButton type="submit" data-design-request :aria-disabled="!valid" :aria-busy="busy">{{busy?t('正在提炼…','Working…'):t('提炼设计方案','Create proposal')}}</UiButton>
        <small>{{t('仅分析本机项目，不写入文件。','Local analysis only. No project files are written.')}}</small>
      </div>
    </form>
    <p v-if="failure" role="alert">{{failure}}</p>
    <section v-if="result" ref="output" tabindex="-1" data-design-proposal aria-labelledby="proposal-heading">
      <h3 id="proposal-heading">{{alternatives.length?t('比较候选方案','Compare options'):result.status==='ready'?t('方案草案','Draft proposal'):t('需要补充信息','More information needed')}} · {{fresh?title:page.title}}</h3>
      <p v-for="item in result.missing" :key="item">{{item}}</p>
      <div v-if="alternatives.length" class="proposal-choices">
        <article v-for="option in alternatives" :key="option.scenarioId" :data-design-option="option.scenarioId">
          <h3>{{option.scenario}}</h3>
          <p>{{option.layout}}</p>
          <div v-if="byId.get(option.scenarioId)?.palette" class="preview-colors" :aria-label="option.color" role="img">
            <span v-for="(hex,tone) in byId.get(option.scenarioId)?.palette?.values" :key="option.scenarioId+':'+tone" :style="{backgroundColor:hex}" />
          </div>
          <p>{{option.style}}</p>
          <p><strong>{{t('取舍','Trade-offs')}}</strong> · {{option.tradeoffs.join(' · ')}}</p>
          <p v-if="option.conflicts.length">{{option.conflicts.join(' · ')}}</p>
          <details>
            <summary>{{t('适用条件与出处','Fit and sources')}} · {{option.upstreamEvidence.length}}</summary>
            <p>{{option.applicability}}</p>
            <p>{{option.constraints.join(' · ')}}</p>
            <p>{{option.risks.join(' · ')}}</p>
            <div v-for="e in option.upstreamEvidence" :key="e.id">
              <strong>{{e.title}}</strong> · {{e.source}} · {{e.license}}
              <code>{{e.sourceKey}}</code>
              <code>{{e.url}}</code>
            </div>
          </details>
          <div class="pick">
            <small>{{option.impact}}</small>
            <button type="button" :data-design-choose="option.scenarioId" :disabled="busy" @click="selectOption(option)">{{t('选择并查看方案','Choose and inspect')}}</button>
          </div>
        </article>
      </div>
      <p v-if="result.layoutNote" data-layout-note>{{result.layoutNote}}</p>
      <fieldset v-if="variant && baseRows" class="layout-picker" data-layout-picker>
        <legend>{{t('比较页面结构','Compare page structures')}}</legend>
        <p>{{fresh
          ? t('只规划命名槽，不生成业务组件、数据或交互。','Named slots only. This does not implement components, data or interactions.')
          : t('只移动已匹配的整行，保留区块、交互和浮层。','Only reorder matching rows. Preserve blocks, interactions and overlays.')}}</p>
        <fieldset class="width-picker">
          <legend>{{t('预览宽度，不改布局','Preview width only. No layout changes.')}}</legend>
          <div>
            <label v-for="screen in screens" :key="screen.width" :class="{chosen:previewWidth===screen.width}">
              <input type="radio" v-model="previewWidth" name="structure-width" :value="screen.width" :data-layout-width="screen.width">
              <span>{{screen.name}} <small>{{screen.width}} px</small></span>
            </label>
          </div>
        </fieldset>
        <div class="layout-grid">
          <label :class="{picked:!useLayout}">
            <span><input v-model="useLayout" type="radio" name="structure" :value="false" data-layout-base>
              {{fresh?t('按场景概括','Scenario outline'):t('保持现有布局','Keep current layout')}}</span>
            <small>{{fresh?result.layout:t('不调整当前主区。','No change to the main area.')}}</small>
            <span class="layout-map" data-layout-original>
              <span v-for="line in previewLines(baseRows)" :key="line[0]?.id">
                <span v-for="block in line" :key="block.id" :title="block.id" :style="{flex:block.span}">{{slotName(block.id)}}</span>
              </span>
            </span>
          </label>
          <label :class="{picked:useLayout}">
            <span><input v-model="useLayout" type="radio" name="structure" :value="true" data-layout-source>
              {{variant.ref.title[lang]}}</span>
            <small>{{sources.get(variant.ref.sourceId)?.name}} · {{variant.ref.id}}</small>
            <span class="layout-map" data-layout-adapted>
              <span v-for="line in previewLines(variant.option.rows)" :key="line[0]?.id">
                <span v-for="block in line" :key="block.id" :title="block.id" :style="{flex:block.span}">{{variant.labels.get(block.id)}}</span>
              </span>
            </span>
          </label>
        </div>
        <p role="status" data-layout-status>
          {{t('当前选择：','Selected: ')}}{{useLayout?variant.ref.title[lang]:fresh?t('场景概括','Scenario outline'):t('现有布局','Current layout')}} ·
          {{previewWidth}} px · {{displayedRows.length}} {{t('行','rows')}} / {{displayedRows.flat().length}} {{t('个槽位','slots')}}
        </p>
        <p><strong>{{sources.get(variant.ref.sourceId)?.name}} · {{t('来源结构适配','Structure adaptation')}}</strong>　{{variant.impact}}</p>
        <details>
          <summary>{{t('适用条件与限制','Fit and limitations')}}</summary>
          <p>{{variant.ref.when[lang]}}</p>
          <p>{{variant.ref.counterexample[lang]}}</p>
        </details>
        <small>{{t('结构示意，不是页面截图。选用来源结构时，对应依据会一并进入草稿。','Structure diagrams, not screenshots. Choosing the source structure includes its citation in the draft.')}}</small>
      </fieldset>
      <section v-if="extras.length" data-design-supplements>
        <h4>{{t('关联参考','Related references')}} · {{extras.length}}</h4>
        <p>{{t('展开查看，按需勾选附给 Agent。不会改变布局、启用动效或写入项目。','Expand to inspect and select what to share with an agent. Nothing changes the layout, enables motion or writes to the project.')}}</p>
        <details v-for="{item,id,origin,scenario:scene} in extras" :key="id" :data-design-supplement="id">
          <summary>
            <small v-if="alternatives.length">{{scene}} · </small>{{item.title}} <small> / {{origin?.name}}</small>
            <strong v-if="attached.includes(id) || projected?.ref.id===item.id"> · {{t('已选','Selected')}}</strong>
          </summary>
          <p>{{item.when}}</p>
          <p>{{item.recommendation}}</p>
          <SourcePattern :sections="item.sections" :geometry="item.geometry" :timing="item.timing" :motion="item.kind==='motion'" />
          <p>{{item.counterexample}}</p>
          <small>{{origin?.author}} · {{item.license}} · {{t('双语摘要','Bilingual summary')}}</small>
          <code>{{item.sourceKey}}</code>
          <code>{{item.url}}</code>
          <p v-if="projected?.ref.id===item.id">{{t('此结构依据随本次选择保留。','This citation accompanies the selected structure.')}}</p>
          <label v-else class="include">
            <input v-model="attached" type="checkbox" :value="id" :data-attach-reference="id">
            {{t('加入比较和草稿交接','Include in comparison and draft handoff')}} · {{item.title}}
          </label>
        </details>
      </section>
      <div v-if="choices.length" class="handoff">
        <p>{{prefersReduced?t('系统已启用减少动态效果。保留静态反馈。','Reduced motion is enabled. Keep feedback static.'):t('交互与动效仅作参考，可不采用。实施时须尊重系统减少动态效果设置。','Interaction and motion guidance is optional. Respect reduced motion in implementation.')}}</p>
        <details data-comparison>
          <summary>{{t('请 Agent 评估 · 预览交接内容','Ask an agent · Preview comparison')}}</summary>
          <p>{{t('仅复制下方预览，不会自动发送。默认保留候选、取舍、核对项和依据编号。','Only the preview below is copied. Nothing is sent. The summary includes options, trade-offs, checks and evidence IDs.')}}</p>
          <label class="include">
            <input v-model="includeSources" type="checkbox" data-include-sources>
            {{t('附完整出处和原文链接','Include full citations and source links')}}
          </label>
          <pre tabindex="0">{{comparison}}</pre>
          <button type="button" data-copy-comparison @click="copyComparison">{{t('复制给 Agent 比较','Copy for agent comparison')}}</button>
          <span v-if="copied" role="status">{{copied==='ok'?t('已复制，未发送。','Copied. Nothing sent.'):t('请手动复制上方内容。','Copy the text above manually.')}}</span>
        </details>
      </div>
      <dl v-if="facts.length && !alternatives.length">
        <div v-for="[label,value] in facts" :key="label"><dt>{{label}}</dt><dd>{{value}}</dd></div>
      </dl>
      <details v-if="result.upstreamEvidence.length" data-design-evidence>
        <summary>{{t('查看设计依据','Sources and rationale')}} · {{result.upstreamEvidence.length}}</summary>
        <div v-for="item in result.upstreamEvidence" :key="item.id" :data-evidence="item.id">
          <strong>{{item.title}}</strong> · {{item.source}} / {{item.sourceKey}} · {{item.license}}
          <p v-if="item.applies">{{item.applies}}</p>
          <p v-if="item.avoid">{{item.avoid}}</p>
          <code>{{item.url}}</code>
        </div>
      </details>
      <div v-if="canAdopt && after" class="compare">
        <p v-if="!fresh">{{t('当前主区','Current main section')}}: {{order(rows)}}</p>
        <p>{{t('建议结构','Proposed structure')}}: {{order(after)}}</p>
        <p v-if="fresh">{{result.route}} · {{result.view}} · {{t('仍需绑定业务视图和路由。','View and route bindings are still required.')}}</p>
        <div class="studio-line">
          <UiButton variant="secondary" data-design-adopt @click="adopt">{{t('将结构加入草稿','Use structure in draft')}}</UiButton>
          <small>{{t('只调整结构。风格和交互是建议，写入前需审阅差异。','Structure only. Styling and interactions are guidance. Review the diff before saving.')}}</small>
        </div>
      </div>
      <p v-else-if="result.status==='ready'">{{t('未建议变更结构。可按以上依据继续编辑。','No structural change proposed. Use the guidance to continue editing.')}}</p>
    </section>
  </section>
</template>

<style scoped>
.layout-picker { border:0; padding:0; min-inline-size:0; margin:.85rem 0 }
.layout-picker legend { font-weight:650; padding:0 }
.layout-picker p { margin-block:.4rem }
.width-picker { border:0; padding:0; margin:.75rem 0; min-inline-size:0 }
.width-picker legend { font-size:.82rem; margin-block-end:.3rem }
.width-picker>div { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.25rem; max-inline-size:27rem }
.proposal .width-picker label { display:flex; justify-content:center; align-items:center; position:relative; min-block-size:2.5rem; border:1px solid var(--rule); border-radius:var(--ui-control-radius); background:var(--ui-bg-canvas); cursor:pointer; text-align:center; padding:.3rem }
.width-picker label small { display:inline-block; white-space:nowrap }
.proposal .width-picker label.chosen { background:var(--ui-brand); color:var(--ui-text-inverse); border-color:var(--ui-brand); font-weight:600 }
.width-picker label.chosen small { color:inherit }
.width-picker input { position:absolute; margin:0; padding:0; opacity:0; inset:0; inline-size:100%; block-size:100%; cursor:pointer }
.width-picker label:focus-within { outline:2px solid var(--ui-brand); outline-offset:2px }
@media (forced-colors:active) {
  .proposal .width-picker label.chosen { outline:2px solid Highlight; outline-offset:-4px }
  .proposal .width-picker label:focus-within { border:2px dashed ButtonText }
}
.layout-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr)); gap:.75rem; margin:.65rem 0 }
.layout-grid label { align-content:start; padding:.8rem; background:var(--ui-bg-canvas); border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); cursor:pointer }
.layout-grid .picked { border-color:var(--ui-brand); box-shadow:inset 0 0 0 1px var(--ui-brand) }
.layout-grid input { inline-size:1rem; block-size:1rem; min-block-size:0; margin:0 .25rem 0 0; padding:0; accent-color:var(--ui-brand); vertical-align:middle }
.layout-grid label>span:first-child { font-weight:600 }
.layout-grid label:focus-within { outline:2px solid var(--ui-brand); outline-offset:2px }
.layout-grid label:hover { border-color:var(--ui-brand) }
.layout-map { display:grid; gap:.3rem; margin-block-start:.4rem }
.layout-map>span { display:flex; gap:.3rem }
.layout-map>span>span { text-align:center; background:var(--ui-bg-subtle); color:var(--ui-text-primary); border-radius:.3rem; padding:.35rem; min-inline-size:0; font-size:.78rem }
.proposal-choices { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr)); gap:.8rem }
.proposal-choices article { display:flex; flex-direction:column; gap:.55rem; border:1px solid var(--rule); background:var(--ui-bg-canvas); padding:.85rem; border-radius:.65rem; min-inline-size:0 }
.proposal-choices h3,.proposal-choices p { margin:0 }
.proposal-choices p { color:var(--ui-text-primary) }
.proposal-choices .pick { display:grid; gap:.45rem; margin-block-start:auto }
.proposal-choices .pick button { color:var(--ui-text-inverse); background:var(--ui-brand) }
.preview-colors { display:flex; border-radius:.35rem; overflow:hidden; border:1px solid var(--rule) }
.preview-colors span { flex:1; block-size:1.6rem }
.proposal-choices code { display:block; font-size:.75rem; line-height:1.5 }
[data-design-supplements] { margin-block-start:1rem }
[data-design-supplement] { border-block-end:1px solid var(--rule) }
[data-design-supplement] code { display:block; font-size:.76rem }
[data-design-supplement] p { margin-block:.4rem }
.proposal label.include { display:flex; align-items:center; gap:.6rem; min-height:2.75rem; cursor:pointer }
.include input { inline-size:1.1rem; block-size:1.1rem; flex-shrink:0 }
.handoff { margin-block:.85rem; padding-block-start:.55rem; border-block-start:1px solid var(--rule) }
.handoff pre { white-space:pre-wrap; max-block-size:11rem; overflow:auto; font-size:.8rem; margin-block:.5rem; background:var(--ui-bg-canvas); padding:.65rem }
.handoff span { margin-inline-start:.5rem }
.proposal,form,.proposal label,.compare { display:grid; gap:.65rem; min-inline-size:0; grid-template-columns:minmax(0,1fr) }
.proposal { font-size:.875rem; padding:.95rem; background:var(--ui-bg-subtle); border-radius:var(--ui-control-radius) }
.proposal h2 { margin-inline-end:auto }
.proposal label { gap:.25rem }
.proposal [aria-pressed=true] { background:var(--ui-brand); color:var(--ui-text-inverse) }
textarea { color:inherit; background:var(--ui-bg-surface); border:1px solid var(--ui-border-default); padding:.6rem; border-radius:var(--ui-control-radius); resize:vertical }
.pair { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr)); gap:.75rem }
.proposal dl { display:grid; gap:.5rem; margin-block:.8rem }
.proposal dl div { display:grid; grid-template-columns:minmax(4rem,17%) minmax(0,1fr); gap:.75rem }
.proposal dd { display:block; font-weight:400; white-space:pre-line }
[data-design-proposal] { scroll-margin-block-start:4rem; overflow-wrap:anywhere; outline-offset:.4rem }
[data-design-evidence] div { padding-block:.6rem; border-block-end:1px solid var(--rule) }
summary { padding-block:.5rem; color:var(--ui-brand); font-weight:600 }
code { user-select:all }
.compare { background:var(--ui-bg-canvas); padding:.75rem; margin-block-start:.6rem }
.compare p { color:inherit }
</style>
