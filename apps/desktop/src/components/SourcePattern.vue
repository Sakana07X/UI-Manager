<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../preferences'
import type { Geometry, Timing } from './references'

const props=defineProps<{sections?:string[]; geometry?:Geometry[]; timing?:Timing; motion:boolean}>()
const grid=computed(()=>{
  const boxes=props.geometry
  return boxes?.length && boxes.length===props.sections?.length ? Math.max(...boxes.map(box=>box.cols)) : 0
})
const sequence=computed(()=>props.sections?.map((label,i)=>{
  const box=grid.value && props.geometry?.[i]
  return {label,order:i+1,style:box?{gridColumn:'span '+box.cols,gridRow:'span '+box.rows}:undefined}
}))
</script>

<template>
  <figure v-if="sequence?.length" data-design-structure>
    <figcaption>{{ t('结构参考','Structure reference') }} · {{ grid?t('上游网格，非原图','Source grid, not a screenshot'):t('上游区块顺序','Source section order') }}</figcaption>
    <ol :data-grid="grid||undefined" :style="grid?{gridTemplateColumns:'repeat('+grid+',minmax(0,1fr))'}:undefined">
      <li v-for="step in sequence" :key="step.order+':'+step.label" :style="step.style">
        <span aria-hidden="true">{{step.order}}</span><b>{{step.label}}</b>
      </li>
    </ol>
  </figure>
  <figure v-if="motion" data-design-motion>
    <figcaption>{{ t('动效参考 · 不自动播放','Motion reference · No autoplay') }}</figcaption>
    <dl v-if="timing" data-design-timing>
      <div><dt>{{t('触发','Trigger')}}</dt><dd>{{timing.trigger}}</dd></div>
      <div><dt>{{t('时长','Duration')}}</dt><dd>{{timing.duration}}</dd></div>
      <div><dt>{{t('缓动','Easing')}}</dt><dd>{{timing.easing}}</dd></div>
    </dl>
    <p>{{t('可不采用。项目禁用动效或系统要求减少动态时，保留静态反馈。','Optional. Keep feedback static if motion is disabled or the user prefers reduced motion.')}}</p>
  </figure>
</template>

<style scoped>
figure { margin:.95rem 0; line-height:1.45; overflow-wrap:anywhere }
figcaption,dt,p { color:var(--ui-text-secondary); font-size:.8rem }
figcaption { margin-block-end:.5rem; font-weight:600 }
ol,dl { display:grid; gap:.35rem; list-style:none; padding:0; margin:0 }
li,dl>div { display:flex; align-items:baseline; gap:.65rem; padding:.55rem .65rem; border-radius:var(--ui-control-radius); background:var(--accent-wash); color:var(--ui-text-primary) }
li span { min-inline-size:1.3rem; color:var(--ui-brand); font-size:.75rem; font-variant-numeric:tabular-nums }
li b,dd { font-size:.86rem; font-weight:550 }
ol[data-grid] { grid-auto-rows:minmax(3rem,auto) }
ol[data-grid] li { padding:.45rem .2rem; flex-direction:column; gap:.15rem; align-items:center; justify-content:center; text-align:center; border:1px solid var(--rule) }
ol[data-grid] b { font-size:.8rem }
dl { grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr)); margin-block-end:.5rem }
dl>div { display:block; min-inline-size:0 }
dd { margin:0 }
</style>
