<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { lang, t } from '../preferences'
import type { StudioSources } from './sources'

const props=defineProps<{cited?:StudioSources; pageId:string; evidenceStale:boolean}>()
const evidenceCopy=ref<'ok'|'manual'>()
const draftHandoff=computed(()=>{
  const trace=props.cited
  if(!trace || trace.pageId!==props.pageId)return ''
  const lines=[
    t('我已选定以下设计方向。请对照页面现状指出取舍、冲突和待确认项，不要改文件。',
      'I chose this direction. Review fit, conflicts and open questions against the page. Do not edit files.'),
    t('以下是起始依据，不是已实施的效果。请勿推断业务内容。','Starting references only, not implemented effects. Do not infer business content.'),
  ]
  if(trace.layout){
    lines.push(t('选用的结构依据：','Selected structure: ')+trace.layout.id,
      trace.layout.sections?.map(part=>part[lang.value]).join(' → ')??'',
      trace.layout.geometry
        ? t('按本项目栅格适配：趋势单列、指标两两分行、动态独占一行。没有跨行或上游组件。','Adaptation: full-width trend, paired metrics and a full-width activity row. No row spans or upstream components.')
        : t('只采用区块顺序，每行一个命名槽。不提供业务组件。','Section order only, one named slot per row. No business components.'))
  }
  for(const {ref,source} of trace.rows){
    lines.push(ref.id+' · '+ref.title[lang.value]+' · '+source.name+' @ '+source.ref,
      ref.recommendation[lang.value],t('避免：','Avoid: ')+ref.counterexample[lang.value])
  }
  return lines.join('\n')
})
watch(draftHandoff,()=>{evidenceCopy.value=undefined})
async function copyEvidence(){
  const text=draftHandoff.value
  if(!text)return
  try{await navigator.clipboard.writeText(text); if(text===draftHandoff.value)evidenceCopy.value='ok'}
  catch{if(text===draftHandoff.value)evidenceCopy.value='manual'}
}
</script>

<template>
  <p v-if="evidenceStale" role="status">{{ t('已载入布局。部分来源缺失或版本已变化，未沿用旧依据。','Layout loaded. Missing or changed sources were not reused.') }}</p>
  <details v-if="cited && draftHandoff" data-draft-evidence class="draft-basis">
    <summary>{{ t('本页草稿依据','Draft sources') }} · {{cited.title}} · {{cited.rows.length}}</summary>
    <p>{{t('保留选用时的依据，后续编辑可能与之不同。保存草稿会在本机保留这些引用，同步不会把它们写入项目。','These are starting references, not later edits. Saved locally with the draft, never synced to your project.')}}</p>
    <p v-if="cited.layout" data-draft-layout>{{t('选用的结构依据','Selected structure')}} · {{cited.layout.title[lang]}}</p>
    <details v-for="{ref:item,source} in cited.rows" :key="item.id">
      <summary>{{item.title[lang]}} · {{source.name}}</summary>
      <p>{{item.when[lang]}} · {{item.recommendation[lang]}}</p>
      <small>{{source.author}} · {{source.license}} · {{item.sourceKey}}</small>
      <code>{{item.url}}</code>
      <code v-if="item.palette">{{item.palette.url}}</code>
    </details>
    <h3>{{t('交接预览','Preview handoff')}}</h3>
    <pre tabindex="0">{{draftHandoff}}</pre>
    <UiButton variant="secondary" data-copy-draft-evidence @click="copyEvidence">{{t('复制本页依据','Copy draft references')}}</UiButton>
    <span v-if="evidenceCopy" role="status">{{evidenceCopy==='ok'?t('已复制，未发送。','Copied. Nothing sent.'):t('请手动复制以上内容。','Copy the preview manually.')}}</span>
  </details>
</template>

<style scoped>
.draft-basis {border-inline-start:.2rem solid var(--ui-brand);background:var(--ui-bg-subtle);padding:.6rem .9rem;font-size:.875rem}
.draft-basis {overflow-wrap:anywhere}
.draft-basis summary {cursor:pointer;color:var(--ui-brand);padding-block:.4rem;font-weight:600}
.draft-basis code {display:block;font-size:.8rem}
.draft-basis pre {white-space:pre-wrap;overflow-wrap:anywhere;max-block-size:14rem;overflow:auto;padding:.75rem;background:var(--ui-bg-canvas)}
.draft-basis h3 {font-size:1rem;margin-block:.75rem .4rem}
</style>
