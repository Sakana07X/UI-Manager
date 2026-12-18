<script setup lang="ts">
import { computed } from 'vue'
import { lang, t } from '../preferences'
import type { catalog, Geometry, Timing } from './references'

type Sections = typeof catalog.entries[number]['sections'] | string[]
const props=defineProps<{sections?:Sections; geometry?:Geometry[]; timing?:Timing; motion:boolean}>()
const grid=computed(()=>{
  const boxes=props.geometry
  return boxes?.length && boxes.length===props.sections?.length ? Math.max(...boxes.map(box=>box.cols)) : 0
})
const patterns:[RegExp,string][] = [
  [/首屏|hero|开场|intro hook/i,
    'M4 6H39V10H4Z M4 15H32 M4 19H25 M4 25H19V30H4Z M46 4H86V31H46Z M48 28L60 14L71 24L79 16L85 23'],
  [/演示|预览|视频|全屏交互|引导式体验|video|preview|mockup|demo|tour|interactive/i,
    'M14 3H76V29H14Z M41 10L52 16L41 22Z M33 33H57'],
  [/常见问题|faq|accordion/i,'M6 3H55 M76 3H84 M80 0V7 M5 9H85 M6 16H46 M76 16H84 M80 12V20 M5 23H85 M6 30H60 M76 30H84 M80 26V34'],
  [/时间线|历程|第.章|第.步|timeline|journey|chapter|step \d/i,
    'M9 18H81 M18 12V24H10V12Z M49 12V24H41V12Z M80 12V24H72V12Z M10 29H23 M41 29H54 M72 29H85'],
  [/待办|进行中|审核|完成$|to do|in progress|in review|done$/i,
    'M5 3H85V15H5Z M10 9H26 M33 9H53 M5 21H85V33H5Z M10 27H26 M33 27H67'],
  [/行动|购买|报名|入口|提交|联系|操作$|保存|删除|返回$|清除|cta|actions|save|delete|back$|clear|purchase|contact/i,
    'M3 7H87V29H3Z M9 14H43 M9 21H35 M56 12H81V24H56Z M65 18H73L70 15 M73 18L70 21'],
  [/价格卡|定价|pricing|price comparison cards/i,
    'M3 7H28V32H3Z M33 3H57V32H33Z M62 7H87V32H62Z M10 14H20 M40 10H50 M69 14H79 M9 24H22 M39 24H52 M68 24H81'],
  [/对比|对照|工单表|明细|商品|议程|规格|jobs|items|comparison|table|lines|schedule|specs/i,
    'M4 4H86V32H4Z M4 11H86 M4 18H86 M4 25H86 M39 4V32 M62 4V32'],
  [/评价|背书|评论|评分|轮播|赞助|标识|证明|成员|testimon|proof|review|carousel|rating|logo|sponsor|members/i,
    'M9 13L4 18L9 23 M81 13L86 18L81 23 M16 5H74V31H16Z M25 18A5 5 0 1 0 35 18A5 5 0 1 0 25 18 M40 15H66 M40 21H57'],
  [/页脚|页尾|footer/i,'M3 6H87 M4 14H22V20H4Z M37 14H54 M37 20H49 M37 26H51 M65 14H83 M65 20H77 M65 26H80'],
  [/流量|趋势|图表|traffic|trends|chart/i,'M5 3V32H86 M9 24L24 16L38 22L51 8L65 13L83 4 M9 28L24 23L38 28L51 17L65 21L83 11'],
  [/营收|活跃用户|转化率|响应时间|指标|合计|revenue|active users|conversion|response|metrics|totals/i,
    'M5 6H44 M5 15H34V28H5Z M46 26L56 17L65 21L83 8 M73 8H83V18'],
  [/标题|工具|导航|筛选|搜索|标签|周期|header|tools|navigation|filters|search|tabs|period|title|checkout/i,
    'M3 9H87V27H3Z M8 14H16V22H8Z M24 18H36 M42 18H54 M65 15H80V21H65Z'],
  [/侧栏|步骤|列表|文件层级|sidebar|steps?|threads|folder|listings/i,
    'M4 3H86V33H4Z M28 3V33 M10 10H22 M10 16H18 M10 22H20 M35 10H77 M35 17H65 M35 24H71'],
  [/表单|设置|配置|检查器|详情|form|settings|configuration|inspector|details/i,
    'M10 5H30 M37 2H80V10H37Z M10 17H26 M37 14H80V22H37Z M58 27H80V33H58Z'],
  [/功能|网格|分类|收益|卡|方案|作品|features?|grid|categories|benefit|cards|solution/i,
    'M3 5H27V31H3Z M33 5H57V31H33Z M63 5H87V31H63Z M9 12H14 M39 12H44 M69 12H74 M9 20H21 M39 20H51 M69 20H81 M9 25H17 M39 25H47 M69 25H77'],
]
const body = 'M6 6H45V10H6Z M6 16H83 M6 22H76 M6 28H58'
const sequence=computed(()=>props.sections?.map((section,i)=>{
  const box=grid.value && props.geometry?.[i]
  const label=typeof section==='string'?section:section[lang.value]
  const names=typeof section==='string'?[section]:[section.zh,section.en]
  const path=patterns.find(([match])=>names.some(name=>match.test(name)))?.[1] ?? body
  return {label,path,order:i+1,style:box?{gridColumn:'span '+box.cols,gridRow:'span '+box.rows}:undefined}
}))
</script>

<template>
  <figure v-if="sequence?.length" data-design-structure>
    <figcaption>{{ t('结构参考','Structure reference') }} · {{ grid?t('上游网格，非原图','Source grid, not a screenshot'):t('上游区块顺序','Source section order') }}</figcaption>
    <ol :data-grid="grid||undefined" :style="grid?{gridTemplateColumns:'repeat('+grid+',minmax(0,1fr))'}:undefined">
      <li v-for="step in sequence" :key="step.order+':'+step.label" :style="step.style">
        <span aria-hidden="true">{{step.order}}</span><svg viewBox="0 0 90 36" aria-hidden="true">
          <path :d="step.path" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="currentColor" fill-opacity=".09"/>
        </svg>
        <b>{{step.label}}</b>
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
li,dl>div { display:flex; align-items:center; gap:.4rem; padding:.35rem .5rem; border-radius:var(--ui-control-radius); background:var(--accent-wash); color:var(--ui-text-primary) }
svg { width:38%; max-width:7rem; color:var(--ui-brand); flex:none }
li span { min-inline-size:1.3rem; color:var(--ui-brand); font-size:.75rem; font-variant-numeric:tabular-nums }
li b,dd { font-size:.86rem; font-weight:550 }
ol[data-grid] { grid-auto-rows:minmax(3rem,auto) }
ol[data-grid] li { padding:.45rem .2rem; flex-direction:column; gap:.15rem; align-items:center; justify-content:center; text-align:center; border:1px solid var(--rule) }
ol[data-grid] svg { width:90%; max-width:6rem }
ol[data-grid] span { min-inline-size:0 }
ol[data-grid] b { font-size:.8rem }
dl { grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr)); margin-block-end:.5rem }
dl>div { display:block; min-inline-size:0 }
dd { margin:0 }
</style>
