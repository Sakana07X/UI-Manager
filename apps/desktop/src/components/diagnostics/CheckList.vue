<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue'
import {checkKeys} from '../../expert'
import {diagnostics,pageId,project,type LayoutCheck} from '../../host'
import {t,lang} from '../../preferences'
import ToolIcon from '../ToolIcon.vue'

type Key=typeof checkKeys[number]
defineProps<{results:Partial<Record<Key,boolean>>;busy:boolean;expanded:boolean;completed:string;missing:boolean}>()
const checks = {project: '项目简报', lock: '版本锁', layout: '页面布局', cli: '命令行', writable: '可写性预检'}
const names = {project:'Project brief', lock:'Asset lock', layout:'Layouts', cli:'Command line', writable:'Write access'}
const hints = computed(()=>({
  project:t('检查当前项目的 UI-Manager 简报是否可用。请核对项目目录和 .ui-manager.json，保留已有配置。','Checks the project brief. Verify the project folder and .ui-manager.json. Keep the existing configuration.'),
  lock:t('检查项目的资产锁。请核对 .ui-manager/lock.json 与简报使用的版本，不要直接删除或覆盖锁。','Checks the project asset lock. Compare .ui-manager/lock.json with the brief. Do not delete or overwrite it.'),
  cli:t('检查本机命令行工具。请在“连接 Agent”中核对本机工具状态；这不代表 Agent 已连接。','Checks the local CLI, not an agent connection. Review local tools under Connect agent.'),
  writable:t('只读预检，未尝试写文件。请核对项目目录的写入权限和只读属性。','Read-only preflight. No file was written. Check permissions and read-only attributes for this project.'),
  layout:t('核对生成清单、公共资源及每页布局文件的完整性。这不检查业务页面是否已绑定。','Verifies the generated manifest, shared assets and page layouts. It does not check whether your views are bound.'),
}))
function layoutReason(detail?:LayoutCheck) {
  switch(detail?.reason) {
    case 'ok':return t('已核对生成文件。','Generated files verified.')
    case 'project-invalid':return t('项目简报无法验证。请先检查简报和版本锁。','Cannot verify the brief. Check the project brief and lock first.')
    case 'manifest-missing':return t('缺少 .ui-manager/generated.json，尚不能核对各页文件。','No .ui-manager/generated.json was found. Individual files could not be verified.')
    case 'manifest-invalid':return t('无法读取生成清单，或其中的摘要格式不正确。','The generated manifest could not be read or its checksums are invalid.')
    case 'manifest-mismatch':return t('清单列出的文件与项目预期文件不一致，尚未逐个核对。','The manifest lists a different set of files than expected. Individual files have not been checked.')
    case 'files-missing':return t('找不到部分生成文件。','Some generated files are missing.')
    case 'files-empty':return t('部分生成文件是空文件。','Some generated files are empty.')
    case 'files-unreadable':return t('无法安全读取部分生成文件。','Some generated files could not be read safely.')
    case 'files-changed':return t('部分文件与上次生成时的内容不一致。先核对差异，不要直接覆盖。','File contents differ from the manifest. Review the differences before overwriting anything.')
    default:return t('没有返回具体原因，无法判断是清单还是布局文件有问题。','No specific reason was returned. The manifest and individual files have not been distinguished.')
  }
}
const active = ref<Key>()
const detail = computed(()=>diagnostics.value?.layoutDetail)
const pinned = ref<Key>()
const focused = ref<Key>()
const copied = ref<'copied'|'manual'>()
function show(key:Key) {
  active.value=key
  copied.value=undefined
}
const help=ref<HTMLElement>()
function toggle(key:Key) {
  if (pinned.value===key) dismiss()
  else {pinned.value=key;show(key);void nextTick(()=>help.value?.focus({preventScroll:true}))}
}
function dismiss() {
  active.value=undefined
  pinned.value=undefined
  focused.value=undefined
  copied.value=undefined
}
function closeDetail() {
  if (help.value?.contains(document.activeElement)) {
    const control=help.value.closest('.report')?.querySelector<HTMLButtonElement>('[data-check="'+active.value+'"]')
    control?.focus({preventScroll:true})
  }
  dismiss()
}
function leave() {
  if (!focused.value) active.value=pinned.value
}
function blur(e:FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node|null)) {
    focused.value=undefined
    active.value=pinned.value
  }
}
const examples=computed(()=>detail.value?.examples?.slice(0,3).filter(file=>
  /^src\/ui-gen\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(file))??[])
function affected(file:string) {
  return project.value?.pages.find(p=>file==='src/ui-gen/'+p.id+'.layout.vue')
}
const reason=computed(()=>layoutReason(detail.value))
const reportText=computed(()=>[
  t('请在当前项目中核查 UI-Manager 生成文件。','Check the generated UI-Manager files in this project.'),
  reason.value,
  ...examples.value,
  t('请先核对简报、锁和生成文件差异。不要覆盖人工修改；需重新生成时先说明影响并请求确认。生成后再次运行诊断。','First inspect the brief, lock and any local edits. Preserve manual changes. Explain any regeneration and ask for approval before writing. Run diagnostics again afterwards.'),
  'ui-manager doctor --json',
  t('确认后按需生成：','Generate only after approval: ')+'ui-manager build --json',
].join('\n'))
async function copyReport() {
  const text=reportText.value
  pinned.value='layout'
  try {await navigator.clipboard.writeText(text);if(active.value==='layout' && text===reportText.value)copied.value='copied'}
  catch {if(active.value==='layout' && text===reportText.value)copied.value='manual'}
}
watch(active,(key,_,cleanup)=>{
  if (!key) return
  const escape=(e:KeyboardEvent)=>{ if(e.key==='Escape')closeDetail() }
  window.addEventListener('keydown',escape)
  cleanup(()=>window.removeEventListener('keydown',escape))
})
function openPage(file:string) {
  const page=affected(file)
  if(page)pageId.value=page.id
}
defineExpose({leave,blur,dismiss})
</script>

<template>
  <dl id="project-checks" class="checks" :class="{settled:!busy, expanded}">
    <div v-for="key in checkKeys" :key="key">
      <dt>
        <button type="button" :data-check="key" :aria-expanded="active===key"
          :aria-controls="active===key ? 'check-detail' : undefined" :aria-describedby="active===key ? 'check-explain' : undefined"
          @mouseenter="show(key)" @focus="focused=key;show(key)" @click="toggle(key)">
          {{ lang === 'zh' ? checks[key] : names[key] }}
        </button>
      </dt>
      <dd :class="{pass:results[key] === true, warn:results[key] === false}">
        <ToolIcon :name="results[key] === true ? 'check' : results[key] === false ? 'warning' : 'unknown'" />
        <span>{{ results[key] === true ? t('通过','Passed') : results[key] === false ? t('需检查','Needs review') : t('未确认','Not confirmed') }}</span>
      </dd>
    </div>
  </dl>
  <section v-if="active" id="check-detail" ref="help" tabindex="-1" :data-check-detail="active" class="check-help">
    <div>
      <strong>{{ lang==='zh'?checks[active]:names[active] }}</strong>
      <button type="button" @click="closeDetail">{{ t('收起','Close') }}</button>
    </div>
    <p id="check-explain">{{ hints[active] }}</p>
    <template v-if="active==='layout' && completed">
      <strong>{{ results.layout===true ? t('已通过产物检查。','Generated file check passed.') : reason }}</strong>
      <p v-if="detail && (detail.reason.startsWith('files-') || detail.reason==='ok')" data-layout-counts>
        {{ t('一致','Matched') }} {{detail.matchedCount}}/{{detail.expectedCount}} ·
        {{t('缺失','Missing')}} {{detail.missingCount}} · {{t('空文件','Empty')}} {{detail.emptyCount}} ·
        {{t('无法读取','Unreadable')}} {{detail.unreadableCount}} · {{t('有改动','Changed')}} {{detail.changedCount}}
      </p>
      <template v-if="results.layout===false">
        <div v-for="file in examples" :key="file">
          <code>{{file}}</code>
          <RouterLink v-if="affected(file)" to="/studio" @click="openPage(file)">{{t('打开此页','Open page')}} · {{affected(file)?.id}}</RouterLink>
        </div>
        <p v-if="!missing">{{t('先让开发助手核对清单和本地修改，确认后再生成布局，回到这里点「重新诊断」。','Have your coding assistant inspect the manifest and edits. Approve generation if needed, then return and select Run again.')}}</p>
        <button type="button" data-diagnostic-copy @click="copyReport">{{ copied==='copied'?t('已复制诊断说明','Instructions copied'):t('复制给开发助手核查','Copy diagnostic instructions') }}</button>
        <pre v-if="copied==='manual'">{{reportText}}</pre>
      </template>
    </template>
  </section>
  <p v-else-if="results.layout===false && !missing && expanded" class="check-help">{{ reason }} {{t('点「页面布局」查看下一步。','Select Layouts for next steps.')}}</p>
</template>

<style scoped>
.checks>div {position:relative;min-inline-size:0}
.checks dt button {padding:0; min-block-size:1.5rem; font:inherit; color:inherit; text-align:start; font-weight:550; text-underline-offset:.2em}
.checks dt button::after {content:"";position:absolute;inset:0}
.checks dt button:is(:hover,:focus-visible,[aria-expanded=true]) {color:var(--ui-brand);text-decoration:underline}
.check-help {grid-column:1/-1; display:grid; gap:.5rem; min-inline-size:0; padding:.75rem 1rem; border-radius:var(--ui-control-radius);background:var(--ui-bg-subtle); font-size:.85rem; line-height:1.55}
.check-help>div {display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:.35rem}
.check-help :is(button,a) {font:inherit; color:var(--ui-brand); text-decoration:underline; padding:.2rem 0; justify-self:start}
.check-help :is(code,pre) {white-space:pre-wrap;overflow-wrap:anywhere}
.check-help p {color:var(--ui-text-secondary);margin:0}
.checks dt {color:var(--ui-text-secondary)}
.checks>div:has(:focus-visible,[aria-expanded=true]) {background:var(--ui-brand-subtle);border-inline-start-color:var(--ui-brand)}
</style>
