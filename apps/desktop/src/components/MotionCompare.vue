<script setup lang="ts">
import { computed, ref, onBeforeUnmount, onMounted, watch } from 'vue'
import { lang, t } from '../preferences'
import { byId, sources, licenseLink } from './references'

// Project references are data, never executable CSS, HTML or script. Only these
// reviewed source revisions have local, interactive demonstrations.
const examples = [
  { kind:'opacity', id:'ui-moments-press-opacity', ref:'a82d4693aa965034e676f0abf3bd4fcbdac8243c' },
  { kind:'scale', id:'animation-handbook-press-scale', ref:'02ef1f4dd387203d696a925f856fc8217309f8fa' },
  { kind:'flip', id:'uiverse-galaxy-face-switch', ref:'adbd2adde0a299a3956ea288fb444ec01891ca41' },
] as const
const guard = byId.get('mwg-motion')
const policy = guard && sources.get(guard.sourceId)
const cancel = byId.get('animation-handbook-cancel-press')
const samples = examples.flatMap(example => {
  const entry = byId.get(example.id)
  const source = entry && sources.get(entry.sourceId)
  if (!source || source.ref!==example.ref || !entry?.timing || !guard || policy?.ref!=='583b65a74d801452949eee62242c1e432b804b1e' ||
      (example.kind==='scale' && !cancel)) return []
  return [{...example, entry, source, timing:entry.timing}]
})
const props=defineProps<{ disabled:boolean; initial?:string }>()
const emit=defineEmits<{back:[]}>()
const frame=ref<HTMLElement>()
// Lift only a verified target to the front. Do not change animation state,
// the comparison selection, or source ordering for normal tab entry.
const target=computed(()=>samples.find(sample=>sample.id===props.initial))
const shown=computed(()=>{
  const first=target.value
  return first?[first,...samples.filter(item=>item!==first)]:samples
})
const media=window.matchMedia('(prefers-reduced-motion: reduce)')
const reduced=ref(media.matches)
const optedOut=ref(reduced.value)
const blocked=computed(()=>reduced.value || props.disabled)
const playing=computed(()=>!optedOut.value && !blocked.value)
const active=ref('')
const on=ref(false)
const chosen=ref<string[]>([])
const selected=computed(()=>samples.filter(s=>chosen.value.includes(s.id)))
const result=ref('')
let serial=0
function release(){active.value=''}
function syncPreference(){reduced.value=media.matches}
function down(e:PointerEvent,id:string){
  if(e.button!==0 || !e.isPrimary) return
  const button=e.currentTarget as HTMLButtonElement
  if(e.isTrusted) button.setPointerCapture(e.pointerId)
  active.value=id
}
function key(e:KeyboardEvent,id:string){
  if(e.key===' ' || e.key==='Enter')active.value=id
}
onMounted(()=>{
  media.addEventListener('change',syncPreference)
  window.addEventListener('blur',release)
  if(target.value && frame.value){
    const example=frame.value.querySelector<HTMLElement>('[data-motion-source]')
    if(example?.dataset.motionSource===target.value.id){
      example.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true})
      frame.value.scrollIntoView({block:'start'})
    }
  }
})
onBeforeUnmount(()=>{
  media.removeEventListener('change',syncPreference)
  window.removeEventListener('blur',release)
})
watch(reduced,value=>{if(value) optedOut.value=true},{flush:'sync'})
watch(blocked,release,{flush:'sync'})
const evidence=computed(()=>{
  const entries=[...selected.value.map(s=>s.entry), ...(chosen.value.includes(examples[1].id)?[cancel]:[]),guard]
  return entries.flatMap(entry=>{
    const source=entry && sources.get(entry.sourceId)
    if(!source || !entry) return []
    return [[entry.title[lang.value]+' · '+entry.id, entry.recommendation[lang.value],
      entry.counterexample[lang.value], ...(entry.timing?[Object.values(entry.timing).join(' · ')]:[]),
      source.name+' · '+source.author+' · '+source.license,entry.url,licenseLink(source)].join('\n')]
  })
})
const brief=computed(()=>[
  t('请比较以下动效和无动效的适用性，保留静态反馈，等我选择。不要改文件或安装依赖。',
    'Compare these behaviors with no motion. Keep static feedback and wait for my choice. Do not edit files or install dependencies.'),
  ...evidence.value,
].join('\n\n'))
watch(brief,()=>{result.value='';serial++},{flush:'sync'})
async function copy(){
  if(!selected.value.length)return
  const request=++serial
  try{
    await navigator.clipboard.writeText(brief.value)
    if(request===serial)result.value=t('已复制，未发送。','Copied, not sent.')
  }catch{
    if(request===serial)result.value=t('请手动选择上方文本复制。','Select and copy the text above.')
  }
}
</script>

<template>
  <section class="compare" ref="frame" data-motion-compare :data-playing="playing" :aria-label="t('动效对比','Compare motion')" @keydown.esc="initial && emit('back')">
    <button v-if="initial" type="button" data-motion-back @click="emit('back')">{{t('返回设计参考','Back to reference')}}</button>
    <div class="intro">
      <div>
        <h2>{{ t('试一试交互反馈','Try the interactions') }}</h2>
        <p>{{ t('按上游参数演示，外观沿用工作台。只在这里预览，不修改项目。','Source parameters with workbench styling. Preview only; no project changes.') }}</p>
      </div>
      <label><input type="checkbox" data-motion-enable :checked="playing" :disabled="blocked" @change="optedOut=!optedOut" />
        {{ reduced?t('系统已减少动态效果','Reduced motion is on'):disabled?t('当前项目未启用动效','Project motion is off'):playing?t('预览动效已开启','Motion on'):t('静态对照 · 启用动效','Static · Enable motion') }}
      </label>
    </div>
    <p v-if="!samples.length">{{ t('当前没有可核对的动效。','No verified motion examples.') }}</p>
    <div class="examples">
      <article v-for="sample in shown" :key="sample.id" :data-motion-example="sample.kind" :data-motion-source="sample.id">
        <header><small>{{ sample.source.name }} · {{ sample.source.license }}</small>
          <h3>{{ sample.entry.title[lang] }}</h3>
        </header>
        <div class="stage">
          <button v-if="sample.kind==='flip'" type="button" class="switch" role="switch"
            :aria-label="t('翻面开关','Flip switch')" :aria-checked="on" @click="on=!on">
            <span class="track" aria-hidden="true"><span class="thumb"><i></i><i></i></span></span>
            {{ on?t('开','On'):t('关','Off') }}
          </button>
          <button v-else type="button" class="press" :data-held="active===sample.id"
            @pointerdown="down($event,sample.id)" @lostpointercapture="release" @pointercancel="release" @pointerup="release"
            @blur="release" @keydown="key($event,sample.id)" @keyup="release">{{ t('按住再松开','Press and release') }}</button>
        </div>
        <strong>{{ sample.timing.duration }}</strong>
        <p>{{ sample.entry.recommendation[lang] }}</p>
        <details>
          <summary>{{ t('取舍与来源','Trade-offs and sources') }}</summary>
          <p>{{ sample.entry.counterexample[lang] }}</p>
          <p>{{ sample.timing.trigger }} · {{ sample.timing.easing }}</p>
          <p>{{ sample.source.author }} · {{ sample.source.version }}</p>
          <code>{{ sample.entry.url }}</code><code>{{ licenseLink(sample.source) }}</code>
          <code v-if="sample.kind==='scale'">{{ cancel?.url }}</code>
        </details>
        <label><input type="checkbox" v-model="chosen" :value="sample.id" data-motion-choose
          :aria-label="t('加入比较：','Compare: ')+sample.entry.title[lang]" />{{ t('加入比较','Add to comparison') }}</label>
      </article>
    </div>
    <details class="policy">
      <summary>{{ t('静态反馈与减少动态效果','Static feedback and reduced motion') }}</summary>
      <p>{{ guard?.recommendation[lang] }}</p>
      <p v-if="policy">{{ policy.name }} · {{ policy.author }} · {{ policy.license }}</p>
      <code>{{ guard?.url }}</code><code v-if="policy">{{ licenseLink(policy) }}</code>
    </details>
    <section v-if="selected.length" class="handoff">
      <h3>{{ t('交给开发助手比较','Compare with an agent') }} · {{ selected.length }}</h3>
      <pre tabindex="0" data-motion-brief>{{ brief }}</pre>
      <button type="button" data-motion-copy @click="copy">{{ t('复制比较内容','Copy comparison') }}</button>
      <span role="status">{{ result }}</span>
    </section>
  </section>
</template>

<style scoped>
.compare { border-top:1px solid var(--rule); line-height:1.55; overflow-wrap:anywhere; scroll-margin-block-start:.75rem }
.compare [data-motion-back] { color:var(--ui-brand); background:var(--accent-wash); margin-top:1rem }
.intro { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; justify-content:space-between; padding:1.25rem 0 }
h2 { font-size:1.2rem }
h3 { font-size:1rem }
p,small,code { color:var(--ui-text-secondary) }
small { font-size:.8rem }
label,button,summary { display:flex; gap:.5rem; min-block-size:2.75rem; align-items:center; cursor:pointer }
summary { display:list-item; padding-block:.65rem; color:var(--ui-brand); font-weight:600 }
input { accent-color:var(--ui-brand) }
.examples { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr)); align-items:start; gap:1rem }
article { background:var(--ui-bg-surface); padding:1rem; border-radius:.85rem; border:1px solid var(--rule); min-width:0 }
article>label { margin-top:.35rem; border-top:1px solid var(--rule) }
.stage { margin:.85rem 0; display:grid; place-items:center; border-radius:.65rem; background:var(--accent-wash); min-height:8.5rem; padding-inline:.6rem }
button { font:inherit; font-weight:600; border:1px solid transparent; border-radius:var(--ui-control-radius); padding:.5rem 1rem; color:var(--ui-text-inverse); background:var(--ui-brand); touch-action:manipulation }
button:focus-visible,input:focus-visible,summary:focus-visible { outline:2px solid var(--ui-brand); outline-offset:3px }
.press[data-held=true] { text-decoration:underline }
.press,.thumb,.thumb i { transition:none }
.switch { color:var(--ui-text-primary); background:transparent; gap:.7rem; padding:.4rem }
.track { display:block; box-sizing:content-box; inline-size:3em; padding:.25em; border-radius:2em; border:1px solid var(--ui-border-default); background:var(--ui-bg-surface) }
.thumb { display:grid; inline-size:1.5em; block-size:1.5em; color:var(--ui-text-primary) }
.thumb i { grid-area:1/1; border:2px solid currentColor; border-radius:50%; backface-visibility:hidden }
.thumb i+i { background:currentColor; transform:rotateY(180deg) }
[aria-checked=true] .track { background:var(--ui-brand) }
[aria-checked=true] .thumb { color:var(--ui-text-inverse); transform:translateX(1.5em) }
[aria-checked=true] i:first-child { transform:rotateY(-180deg) }
[aria-checked=true] i+i { transform:rotateY(0) }
@media (prefers-reduced-motion:reduce) {
  [aria-checked=true] .thumb { transform:none; transition:none; margin-inline-start:auto }
  .thumb i+i { display:none; transform:none }
  [aria-checked=true] i:first-child { transform:none; background:currentColor }
}
@media (prefers-reduced-motion:no-preference) {
  [data-playing=true] .thumb,[data-playing=true] .thumb i { transition:transform 400ms ease }
  [data-playing=true] [data-motion-example=scale] .press { transition:transform 180ms cubic-bezier(.34,1.56,.64,1) }
  [data-playing=true] [data-motion-example=scale] .press[data-held=true] { transform:scale(.95); transition:transform 80ms ease }
  [data-playing=true] [data-motion-example=opacity] .press[data-held=true] { transition:opacity 45ms cubic-bezier(.2,.8,.2,1); opacity:.78 }
}
@media (prefers-reduced-motion:no-preference) and (hover:hover) and (pointer:fine) {
  [data-playing=true] [data-motion-example=opacity] .press[data-held=false]:hover { opacity:.91 }
}
code,pre { font: .8rem/1.55 var(--ui-mono,monospace); display:block; overflow-wrap:anywhere; white-space:pre-wrap; user-select:text; margin:.5rem 0 }
pre { padding:1rem; border-radius:.6rem; background:var(--ui-bg-subtle); max-block-size:35dvh; overflow:auto }
.handoff { border-top:1px solid var(--rule); padding:1rem 0 }
.handoff button { display:inline-flex; margin-right:.65rem }
.policy { margin:.85rem 0 }
@media (forced-colors:active) {
  button { border-color:ButtonText }
  .thumb i+i { background:ButtonText }
}
</style>
