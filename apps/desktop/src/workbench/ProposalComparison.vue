<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { lang, t } from '../preferences'
import { byId, sources } from '../components/references'
import { proven, type Proposal, type LayoutVariant } from './proposal'

const props=defineProps<{choices:Proposal[];projected?:LayoutVariant;attachedTo:(scenario:string,id:string)=>boolean}>()
const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
const prefersReduced=ref(reduced.matches)
function motionPref(){prefersReduced.value=reduced.matches}
onMounted(()=>reduced.addEventListener('change',motionPref))
onUnmounted(()=>reduced.removeEventListener('change',motionPref))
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

function appendSources(lines:string[],evidence:Set<string>) {
  lines.push('',t('完整出处：','Sources:'))
  for(const id of evidence){
    const ref=byId.get(id)!
    const source=sources.get(ref.sourceId)!
    lines.push([id,source.name,source.author,source.license,ref.sourceKey].join(' · '),ref.url)
    if(ref.palette)lines.push(ref.palette.sourceKey+' · '+ref.palette.url)
  }
}

function addReferences(v:Proposal,lines:string[],evidence:Set<string>,checks:Map<string,number[]>) {
  for(const addon of v.complements??[]){
    if(!props.attachedTo(v.scenarioId,addon.id))continue
    const ref=byId.get(addon.id)!
    evidence.add(addon.id)
    lines.push('   + '+ref.title[lang.value]+': '+ref.recommendation[lang.value])
    if(ref.sections?.length)lines.push(ref.sections.map(part=>part[lang.value]).join(' → '))
    if(props.projected?.ref.id===ref.id)lines.push(t('选择此结构：','Selected structure: ')+props.projected.impact)
    if(ref.timing)lines.push([ref.timing.trigger,ref.timing.duration,ref.timing.easing].join(' · '))
    if(ref.kind==='motion')checks.set(t('动效可选，遵循项目与系统减少动态设置。','Motion is optional. Respect project and reduced-motion settings.'),[])
  }
}
const comparison=computed(()=>{
  const options=props.choices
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
    const issues=new Set([...v.missing,...unresolved,...v.conflicts.map(comparisonCheck)])
    for(const issue of [...issues].filter(Boolean)) checks.set(issue,[...(checks.get(issue)??[]),i+1])
    addReferences(v,lines,evidence,checks)
  }
  if(checks.size)lines.push(t('需核对：','Check:'))
  for(const [issue,indexes] of checks){
    const label=indexes.length && indexes.length<options.length?'['+indexes.join(',')+'] ':''
    lines.push(label+issue)
  }
  const support=[...evidence].filter(id=>!scenarios.has(id))
  if(support.length)lines.push(t('依据：','Evidence: ')+support.join(', '))
  if(includeSources.value)appendSources(lines,evidence)
  return lines.join('\n')
})
watch(comparison,()=>{copied.value=undefined},{flush:'sync'})
async function copyComparison(){
  const text=comparison.value
  if(!text)return
  try {
    await navigator.clipboard.writeText(text)
    if(text===comparison.value)copied.value='ok'
  }catch{if(text===comparison.value)copied.value='manual'}
}
</script>

<template>
  <div class="handoff">
    <p>{{prefersReduced?t('系统已启用减少动态效果。保留静态反馈。','Reduced motion is enabled. Keep feedback static.'):t('交互与动效仅作参考，可不采用。实施时须尊重系统减少动态效果设置。','Interaction and motion guidance is optional. Respect reduced motion in implementation.')}}</p>
    <details data-comparison>
      <summary>{{t('预览交接内容','Preview comparison')}}</summary>
      <p>{{t('仅复制下方预览，不会自动发送。默认保留候选、取舍、核对项和依据编号。','Only the preview below is copied. Nothing is sent. The summary includes options, trade-offs, checks and evidence IDs.')}}</p>
      <label class="include">
        <input v-model="includeSources" type="checkbox" data-include-sources>
        {{t('附完整出处和原文链接','Include full citations and source links')}}
      </label>
      <pre tabindex="0">{{comparison}}</pre>
      <button type="button" data-copy-comparison @click="copyComparison">{{t('复制比选摘要','Copy comparison')}}</button>
      <span v-if="copied" role="status">{{copied==='ok'?t('已复制，未发送。','Copied. Nothing sent.'):t('请手动复制上方内容。','Copy the text above manually.')}}</span>
    </details>
  </div>
</template>

<style scoped>
.handoff { margin-block:.85rem; padding-block-start:.55rem; border-block-start:1px solid var(--rule) }
.handoff pre { white-space:pre-wrap; max-block-size:11rem; overflow:auto; font-size:.8rem; margin-block:.5rem; background:var(--ui-bg-canvas); padding:.65rem }
.handoff span { margin-inline-start:.5rem }
</style>
