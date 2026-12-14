<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../preferences'
import type { LayoutVariant, Proposal } from './proposal'

const props=defineProps<{result:Proposal;projected?:LayoutVariant}>()
const facts=computed(()=>{
  const v=props.result
  const shape=props.projected?.option??v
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
</script>

<template>
  <dl v-if="facts.length && !result.candidates?.length">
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
</template>

<style scoped>
dl { display:grid; gap:.5rem; margin-block:.8rem }
dl div { display:grid; grid-template-columns:minmax(4rem,17%) minmax(0,1fr); gap:.75rem }
dd { display:block; font-weight:400; white-space:pre-line }
[data-design-evidence] div { padding-block:.6rem; border-block-end:1px solid var(--rule) }
</style>
