<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, onUnmounted, ref, toRefs, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { bound, designGoals, project, requestedScenario } from '../host'
import { lang, t } from '../preferences'
import { blockTitle, type Page, type Row, type DraftEvidence } from './model'
import { catalog, sources, byId } from '../components/references'
import { scenarios, proven, layoutVariant, type Evidence, type Complement, type Proposal } from './proposal'
import ProposalComparison from './ProposalComparison.vue'
import KitContextBar from './KitContextBar.vue'
import ProposalOptions from './ProposalOptions.vue'
import ProposalStructure from './ProposalStructure.vue'
import ProposalDetails from './ProposalDetails.vue'
import SourcePattern from '../components/SourcePattern.vue'

const props = defineProps<{page:Page; base:string; blocked:boolean; plan:{fresh:boolean;name:string;id:string;newBrief:string}}>()
const emit=defineEmits<{requested:[];accept:[value:{revision:string; pageId:string; evidence:DraftEvidence; page?:Page; rows?:Row[]}]}>()
const {fresh,name,id,newBrief}=toRefs(props.plan)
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
const layoutId=ref('')
const layouts=computed(()=>catalog.entries.filter(item=>item.kind==='layout' && item.sections?.length &&
  item.appliesTo?.includes(scenario.value)))
watch(scenario,()=>{layoutId.value=''}, {flush:'sync'})
function importScenario(){
  const source=requestedScenario.value
  if(props.blocked || !source)return
  requestedScenario.value=undefined
  emit('requested')
  if(!source.id){fresh.value=false;return}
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

// Checking a citation never selects a structure. Only the layout picker below
// can substitute a reviewed arrangement in the local draft.
const useLayout=ref(false)
const variant=computed(()=>layoutVariant(result.value))
const projected=computed(()=>useLayout.value ? variant.value : undefined)
const attachedTo=(scenario:string,id:string)=>attached.value.includes(scenario+':'+id) ||
  (scenario===result.value?.scenarioId && projected.value?.ref.id===id)
const attached=ref<string[]>([])
const extras=computed(()=>choices.value.flatMap(option=>(option.complements??[]).map(item=>({
  scenario:option.scenario, id:option.scenarioId+':'+item.id, item,
  origin:sources.get(byId.get(item.id)?.sourceId??''),
}))))
async function selectOption(item:Proposal) {
  if(!valid.value || !alternatives.value.includes(item) || !proven(item))return
  const marked=attached.value.slice()
  inspectedScenario.value=item.scenarioId
  await request()
  if(result.value?.scenarioId===item.scenarioId){
    attached.value=extras.value.filter(entry=>marked.includes(entry.id)).map(entry=>entry.id)
  }
}
let generation=0
function invalidate(){
  generation++
  attached.value=[]
  useLayout.value=false
  result.value=undefined
  busy.value=false
  failure.value=''
}
watch(fresh,()=>{priority.value='';inspectedScenario.value=''}, {flush:'sync'})
onUnmounted(()=>{generation++})
watch([goal,scenario,layoutId,priority,fresh,id,name,lang,()=>props.base,()=>props.blocked,()=>project.value?.revision,()=>project.value?.id],invalidate,{flush:'sync'})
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
const order=(list:Row[])=>list.map(r=>r.blocks.map(b=>b.id).join(' + ')).join(' → ')
const baseRows=computed(()=>fresh.value?result.value?.page?.regions.main:rows.value)
const after=computed(()=>projected.value?.option.rows ?? (fresh.value?result.value?.page?.regions.main:result.value?.patch?.rows))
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
    <KitContextBar v-model:goal="goal" :blocked="blocked"/>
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
            <option v-for="block in blocks" :key="block.id" :value="block.id">{{blockTitle(block)}}</option>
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
    <template v-if="result">
      <section class="proposal-output" ref="output" tabindex="-1" data-design-proposal aria-labelledby="proposal-heading">
        <h3 id="proposal-heading">{{alternatives.length?t('比较候选方案','Compare options'):result.status==='ready'?t('方案草案','Draft proposal'):t('需要补充信息','More information needed')}} · {{fresh?title:page.title}}</h3>
        <p v-for="item in result.missing" :key="item">{{item}}</p>
        <ProposalOptions v-if="alternatives.length" :alternatives="alternatives" :busy="busy" @choose="selectOption"/>
        <p v-if="result.layoutNote" data-layout-note>{{result.layoutNote}}</p>
        <ProposalStructure v-if="variant && baseRows" v-model="useLayout" :variant="variant" :base-rows="baseRows" :fresh="fresh" :result="result"/>
        <section v-if="extras.length" data-design-supplements>
          <h4>{{t('关联参考','Related references')}} · {{extras.length}}</h4>
          <p>{{t('展开查看，按需勾选交接内容。不会改变布局、启用动效或写入项目。','Expand to inspect and select what to share in the handoff. Nothing changes the layout, enables motion or writes to the project.')}}</p>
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
        <ProposalComparison v-if="choices.length" :choices="choices" :projected="projected" :attached-to="attachedTo"/>
        <ProposalDetails :result="result" :projected="projected"/>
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
    </template>
  </section>
</template>

<style scoped>
[data-design-supplements] { margin-block-start:1rem }
[data-design-supplement] { border-block-end:1px solid var(--rule) }
[data-design-supplement] code { display:block; font-size:.76rem }
[data-design-supplement] p { margin-block:.4rem }
.proposal,form,.proposal label,.compare { display:grid; gap:.65rem; min-inline-size:0; grid-template-columns:minmax(0,1fr) }
.proposal { font-size:.875rem; padding:.95rem; background:var(--ui-bg-subtle); border-radius:var(--ui-control-radius) }
.proposal h2 { margin-inline-end:auto }
.proposal label { gap:.25rem }
.proposal [aria-pressed=true] { background:var(--ui-brand); color:var(--ui-text-inverse) }
textarea { color:inherit; background:var(--ui-bg-surface); border:1px solid var(--ui-border-default); padding:.6rem; border-radius:var(--ui-control-radius); resize:vertical }
.pair { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr)); gap:.75rem }
[data-design-proposal] { scroll-margin-block-start:4rem; overflow-wrap:anywhere; outline-offset:.4rem }
.compare { background:var(--ui-bg-canvas); padding:.75rem; margin-block-start:.6rem }
.compare p { color:inherit }
.proposal-output {display:grid;grid-template-columns:minmax(0,1fr);gap:.65rem;margin-block:var(--ui-gap)}
.proposal-output > h3 {margin:0; font-size:1rem}
</style>
