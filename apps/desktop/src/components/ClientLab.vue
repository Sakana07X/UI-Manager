<script setup lang="ts">
import { computed, nextTick, onActivated, ref, watch } from 'vue'
import { UiButton, UiCard } from '@ui-manager/components'
import UiIcon from './UiIcon.vue'
import ToolIcon from './ToolIcon.vue'
import BindingStatus from './BindingStatus.vue'
import BindingBatch from './BindingBatch.vue'
import { t } from '../preferences'
import { designGoals, diagnostics, project, pageId, selectedPage, context, contextBusy, contextFailed, readContext, readStatus } from '../host'

const query = ref('')
const info=ref<HTMLElement>()
async function jump(id:string){
  query.value=''
  pageId.value=id
  await nextTick()
  revealCurrent()
  info.value?.focus({preventScroll:true})
  info.value?.scrollIntoView({block:'center',behavior:'instant'})
}
const intent = designGoals
const search = ref<HTMLInputElement>()
const editor = ref<HTMLTextAreaElement>()
const result = ref<'copied'|'manual'>()
const options = computed(() => {
  const term=query.value.trim().toLowerCase().replaceAll('\\','/')
  return project.value?.pages.filter(page =>
    [page.title,page.id,page.route,page.view].join(' ').toLowerCase().includes(term)) ?? []
})
const matched = computed(() => options.value.some(page => page.id === pageId.value))
function chooseOnly(event:KeyboardEvent) {
  if (event.isComposing || options.value.length !== 1) return
  pageId.value = options.value[0]!.id
  void nextTick(() => editor.value?.focus())
}
function clearFilter() {
  query.value=''
  search.value?.focus()
}
const pageList=ref<HTMLElement>()
function revealCurrent(){
  const list=pageList.value
  if(!list?.isConnected)return
  const current=list.querySelector<HTMLElement>('button[aria-pressed="true"]')
  if(!current)return
  // Scroll only the page rail, leaving focus, the window and the editor in place.
  const area=list.getBoundingClientRect(),item=current.getBoundingClientRect()
  const x=item.left-area.left-list.clientLeft
  const y=item.top-area.top-list.clientTop
  const left=x<0||x+item.width>list.clientWidth?x:0
  const top=y<0?y:Math.max(0,y+item.height-list.clientHeight)
  if(left||top)list.scrollBy({left,top,behavior:'instant'})
}
watch([pageId,query],revealCurrent,{flush:'post'})
onActivated(revealCurrent)
// A page selected from Review or Studio takes precedence over a prior local filter.
watch(pageId, () => { if (!matched.value) query.value='' })
const pending = computed(() => project.value?.bindingPending?.includes(context.value?.view ?? ''))
const layoutReady = computed(() => diagnostics.value?.checks.layout === true)
const layoutMissing = computed(() => diagnostics.value?.layoutDetail?.reason === 'manifest-missing')
// Without a matching build record, bindingPending is the imported inventory,
// not a count of missing bindings. Keep this distinction in the clipboard too.
const hasPendingRecord = computed(()=>project.value?.bindingStatus==='pending')
const pendingViews = computed(()=>{
  const list=new Set(project.value?.bindingPending)
  return project.value?.pages.filter(page=>page.view && list.has(page.view)
    && /^(?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-]+\.vue$/u.test(page.view)) ?? []
})
const batch = computed(()=>{
  if (pendingViews.value.length<2) return ''
  return [
    hasPendingRecord.value
      ? t('仅核对构建记录中下列待核实页面的布局绑定。先只读检查，不写文件。','Inspect only the pending pages listed in the build record. Start read-only. Do not write files.')
      : t('暂无匹配的构建记录。以下是导入页清单，并非未绑定清单。先只读检查，不写文件。','No matching build record. These are imported pages, not a list of unbound views. Start read-only. Do not write files.'),
    t('确认当前目录为受管项目根目录后，运行 ui-manager doctor --json，核对简报、锁和布局文件。如有缺失或冲突，先报告并停止，不要覆盖。','Confirm the working directory is the managed project root, then run ui-manager doctor --json. Verify the brief, lock and generated layouts. Stop and report missing or conflicting files. Never overwrite them.'),
    t('逐页使用 ui-manager context --page <id> --json，核对实际路由、业务视图、布局和命名插槽。区分已绑定、待绑定和无法确认的页面。','Use ui-manager context --page <id> --json for each page. Check actual routes, views, layouts and named slots. Distinguish bound, missing and unverified pages.'),
    t('先给出拟议差异，逐批征得我的确认再改。保留现有内容和业务逻辑，不手改 src/ui-gen，不提交。','Show proposed diffs first. Get my approval for each batch before editing. Keep content and logic intact. Do not edit src/ui-gen manually or commit.'),
    t('逐页用 ui-manager binding status --page <id> --workspace-dir . --json 核对源码绑定。ui-manager check --page <id> --json 还可能受项目级问题影响。请分别报告，构建需另行确认。','Verify source bindings with ui-manager binding status --page <id> --workspace-dir . --json. Report ui-manager check --page <id> --json separately; project-wide issues may block it. Get separate approval for any build.'),
    ...pendingViews.value.map(page=>page.id+' · '+page.view),
  ].join('\n')
})
const batchResult=ref<'copied'|'manual'>()
watch(batch,()=>{batchResult.value=undefined})
async function copyBatch(){
  const text=batch.value
  if(!text)return
  try {await navigator.clipboard.writeText(text);if(batch.value===text)batchResult.value='copied'}
  catch {if(batch.value===text)batchResult.value='manual'}
}
const handoff = computed(() => {
  const ctx = context.value
  if (!matched.value || !ctx || !selectedPage.value || ctx.page !== selectedPage.value.id) return ''
  const id = selectedPage.value.id
  return [
    t('项目：','Project: ') + project.value?.name,
    t('页面：','Page: ') + selectedPage.value.title + ' · ' + ctx.view + t(' · 简报路径（核对路由后使用）：',' · Brief path (verify against router): ') + selectedPage.value.route,
    t('设计要求：','Design goal: ') + (intent.value[id]?.trim() || t('按当前布局完成此页面，保留业务逻辑。','Implement the current layout without changing business logic.')),
    t('先核对项目根目录和页面 ID：','Confirm the project root and page ID first: ') + id,
    t('有终端时，使用 UI-Manager CLI + Skill。先读取页面和批注，改完后检查同一页。','With a terminal, use UI-Manager CLI + Skill. Read the page and notes first, then check the same page after editing.'),
    t('区块：','Sections: ') + ctx.rows.flat().join(', ') + (ctx.complete ? '' : t('（更多见完整上下文）',' (partial)')),
    t('遵循项目配色、动效与门禁：','Follow the project palette, motion and checks: ') + [ctx.theme,ctx.motion,ctx.gate].join(' · '),
    ...(pending.value ? [
      ...(layoutReady.value ? [] : [t('先核对生成清单和本地修改；如需生成，说明影响并征得同意，不要覆盖已有文件。','Review the manifest and local changes. Explain the impact and ask before generating. Do not overwrite existing files.')]),
      t('核实插槽绑定。若缺失，先征得同意，再保留现有页面内容并绑定以下布局的 content 命名插槽：','Verify slot bindings. If missing, ask for approval first, preserve the existing view and bind the named content slot in ') + 'src/ui-gen/' + id + '.layout.vue',
    ] : []),
    t('不要手改 src/ui-gen。完成后运行页面检查并列出修改、未完成项和预览方式；不要提交。','Do not edit src/ui-gen manually. Check the page and report the changes, remaining work and preview steps. Do not commit.'),
    t('从项目根目录运行。Windows 安装版不自动设置 PATH，可用已确认的 ui-manager.exe 完整路径代替命令名。','Run from the project root. Windows setup leaves PATH unchanged. Use the confirmed full path of ui-manager.exe if needed.'),
    ...(pending.value && !layoutReady.value ? [t('仅在确认需要生成后：','Only after approval to generate: ')+'ui-manager build --json'] : []),
    'ui-manager binding status --page ' + id + ' --workspace-dir . --json',
    t('此命令只检查本页源码，不验证运行效果。check 还可能报告项目级问题。需要更新构建记录时，先说明影响并另行征得同意。','This checks saved bindings only, not runtime behavior. Check may report project-wide issues. Explain the impact and obtain separate approval before updating build records.'),
    'ui-manager context --page ' + id + ' --json',
    'ui-manager review pull --page ' + id + ' --json',
    'ui-manager check --page ' + id + ' --json',
    t('仅在没有终端时，改用本项目的 MCP stdio，不要重复执行。workspaceDir 为项目根目录绝对路径，pageId 为 ', 'Only without a terminal, use this project’s MCP stdio instead. Do not run both. Set workspaceDir to the absolute project root and pageId to ') + id + (pending.value && !layoutReady.value ? t('。仅在确认需要生成后调用 build（仅传 workspaceDir）。','; only call build with workspaceDir after approval to generate.') : t('。','.')),
    t('MCP 对应操作：context、review_pull、check。缺少工具时请先说明，不要自行安装或修改 PATH。','Equivalent MCP tools: context, review_pull, check. Report missing tools without installing them or changing PATH.'),
  ].join('\n')
})
watch(handoff, () => {result.value=undefined})
async function copy() {
  const text = handoff.value
  if (!text) return
  try {await navigator.clipboard.writeText(text);if (handoff.value===text) result.value='copied'}
  catch {if (handoff.value===text) result.value='manual'}
}
async function refresh() {await readStatus();await readContext()}
</script>

<template>
  <UiCard class="panel lab" aria-labelledby="pages-title">
    <header class="bar">
      <h2 id="pages-title">{{ t('项目页面','Project pages') }} <small>{{ project?.pages.length }}</small></h2>
      <div class="page-actions">
        <BindingBatch v-if="project?.ready && project.target==='vue3' && !project.readOnly" @choose="jump"/>
        <UiButton variant="quiet" :disabled="contextBusy" :aria-label="t('刷新上下文','Refresh context')" @click="refresh">
          <ToolIcon name="refresh" /><span class="refresh-label">{{ t('刷新上下文','Refresh context') }}</span>
        </UiButton>
      </div>
    </header>
    <details v-if="batch" class="binding-batch" data-binding-batch>
      <summary>{{t('给助手的绑定说明','Binding instructions for an agent')}} · {{hasPendingRecord?t('构建记录中待核实','Pending in build record:'):t('导入页清单','Imported pages:')}} {{pendingViews.length}} {{t('页','pages')}}</summary>
      <p>{{hasPendingRecord?t('以下是上次读取的构建记录，不随单页核对或页面筛选改变。','Uses the last build record, independent of page checks and filters. '):t('暂无匹配的构建记录。导入页清单不代表这些页面尚未绑定。','No matching build record. Imported pages may already be bound. ')}}{{t('仅复制说明、页面 ID 和相对路径，不自动发送、写入或绑定。','Copies instructions, page IDs and relative paths only. No automatic sending, writing or binding.')}}</p>
      <UiButton variant="secondary" data-copy-batch @click="copyBatch">{{t('复制批量绑定说明','Copy batch binding instructions')}}</UiButton>
      <span v-if="batchResult" role="status">{{batchResult==='copied'?t('已复制，未发送。','Copied. Nothing sent.'):t('请手动复制下方内容。','Copy the text below manually.')}}</span>
      <pre tabindex="0">{{batch}}</pre>
    </details>
    <div class="lab-body">
      <div class="catalog">
        <label class="filter">
          <UiIcon name="tabler:search"/>
          <input type="search" ref="search" v-model="query" @keydown.enter="chooseOnly" :aria-label="t('筛选页面','Filter pages')" :placeholder="t('搜索页面或路由','Search pages or routes')">
        </label>
        <div ref="pageList" class="options" role="group" :aria-label="t('项目页面','Project pages')">
          <button v-for="item in options" :key="item.id" type="button" :data-project-page="item.id" aria-controls="project-page"
            :aria-pressed="pageId === item.id" @click="pageId = item.id">
            <span>{{ item.title }}</span><small :class="{view:item.view}">{{ item.view || item.id }}</small>
          </button>
        </div>
      </div>
      <article v-if="!matched" id="project-page" class="page-prompt">
        <p role="status">{{ !options.length ? t('没有匹配的页面。','No matching pages.')
          : options.length === 1 ? t('点击结果或按回车，开始编辑该页面。','Choose the result or press Enter to edit this page.')
          : t('请先从筛选结果中选择页面。','Select a matching page to edit.') }}</p>
        <UiButton variant="secondary" @click="clearFilter">{{t('清空筛选','Clear filter')}}</UiButton>
      </article>
      <article v-else id="project-page" aria-labelledby="page-title">
        <div :key="pageId" class="client-info">
          <header class="bar">
            <h3 id="page-title" ref="info" tabindex="-1">{{ selectedPage?.title }}</h3>
            <code>{{ selectedPage?.view || selectedPage?.id }}</code>
          </header>
          <p v-if="contextFailed" role="alert">{{ t('无法读取页面，请刷新或重新打开项目。','Refresh or reopen the project to read the page.') }}</p>
          <p v-else-if="contextBusy" role="status">{{ t('正在读取页面…','Reading page…') }}</p>
          <template v-else-if="context">
            <p>{{ t('简报路径（非实测路由）','Brief path (unverified route)') }} · {{selectedPage?.route}}</p>
            <p data-page-summary>
              {{ context.rows.flat().length }}{{ context.complete ? '' : '+' }}
              {{t('个区块',context.complete && context.rows.flat().length===1?'section':'sections')}} ·
              {{context.notes}} {{t('条待处理批注',context.notes===1?'open note':'open notes')}}
              <template v-if="context.theme"> · {{t('项目主题：','Project theme: ')}}{{context.theme}}</template>
            </p>
            <p v-if="pending" class="binding-note">{{ layoutMissing
              ? t('先在「工作区诊断」预览并生成初始布局，再核实本页的插槽绑定。','Preview and create initial layouts under Workspace checks, then verify slot bindings for this page.')
              : layoutReady && !hasPendingRecord ? t('布局文件已就绪。暂无匹配的构建记录，可直接核对本页源码。','Layout files are ready. No matching build record. Check this page’s source below.')
              : layoutReady ? t('布局文件已就绪。构建记录尚未确认本页绑定。','Layout files are ready. The build record has not confirmed this page’s binding.')
              : t('导入布局的生成状态需核实，请查看工作区诊断。','Review Workspace checks for the imported layout status.') }}</p>
            <p v-else-if="selectedPage?.imported && project?.bindingStatus==='confirmed'">{{t('上次读取的构建记录已核实全部导入页，仅代表构建时的静态检查。','The last build record confirms all imported pages. This reflects static checks at build time only.')}}</p>
          </template>
          <BindingStatus v-if="selectedPage?.view && project?.target==='vue3' && !project.readOnly" :id="selectedPage.id" :view="selectedPage.view"/>
        </div>
        <label class="design-intent">{{ t('设计要求','Design goal') }}
          <textarea ref="editor" v-model="intent[pageId]" rows="3" maxlength="2400" :placeholder="t('希望改哪里？说明目标、交互和需要保留的内容。','Describe the goal, interactions and what to keep.')"></textarea>
        </label>
        <details v-if="handoff" :open="result==='manual'">
          <summary>{{ t('查看交接内容','Preview handoff') }} · {{ selectedPage?.title }}</summary><p class="handoff-help">{{t('在工作区顶部选择「连接 Agent」，可查看本机命令或生成本项目的 MCP 配置。复制交接内容不会自动连接。','Select Connect agent at the top of the workspace for local commands or this project’s MCP configuration. Copying this handoff does not connect a client.')}}</p>
          <pre>{{ handoff }}</pre>
        </details>
        <div class="actions">
          <UiButton :disabled="!handoff" data-copy-handoff :data-copied="result==='copied'" @click="copy"><ToolIcon :name="result==='copied' ? 'check' : 'copy'" />{{ result==='copied' ? t('已复制','Copied') : t('复制给开发助手','Copy for coding assistant') }}</UiButton>
          <RouterLink to="/studio"><ToolIcon name="studio" size="1rem"/>{{ t('提炼设计方案','Design in Studio') }}</RouterLink>
          <RouterLink to="/review"><ToolIcon name="review" size="1rem"/>{{ t('预览与批注','Preview and annotate') }}</RouterLink>
        </div>
        <p role="status" class="copy-state" :data-result="result">{{ result==='copied' ? t('已复制，请粘贴到项目对应的助手会话。','Copied. Paste into your coding assistant for this project.') : result==='manual' ? t('请选中上方内容手动复制。','Select the text above to copy it.') : t('只复制到剪贴板，不自动发送或修改项目。','Copies to the clipboard only. Nothing is sent or written to the project.') }}</p>
      </article>
    </div>
  </UiCard>
</template>

<style scoped>
.lab > .bar {flex-wrap:wrap;gap:.5rem}
.page-actions {display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;min-inline-size:0}
.page-actions > button {max-inline-size:100%;white-space:normal}
@media (max-width: 40rem) { .refresh-label { display: none } }
.binding-batch { min-inline-size:0; padding:.15rem .75rem; background:var(--ui-bg-subtle); border-radius:var(--ui-control-radius) }
.binding-batch :is(p,span) { font-size:.8125rem; line-height:1.6; color:var(--ui-text-secondary); margin:0 0 .6rem }
.binding-batch span { margin-inline:.5rem }
.binding-batch pre { max-block-size:15rem; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font:.8125rem/1.55 var(--ui-mono) }
.binding-batch button { max-inline-size:100%; white-space:normal }
.client-info code {white-space:normal; overflow-wrap:anywhere; min-inline-size:0}
.lab .options small.view {display:block; white-space:normal; overflow-wrap:anywhere; max-inline-size:100%}
</style>
