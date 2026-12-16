<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, ref, toRefs, watch } from 'vue'
import { UiButton, UiCard, UiToolbar } from '@ui-manager/components'
import StudioPages from './StudioPages.vue'
import BindingStatus from '../components/BindingStatus.vue'
import { project as workspace, statusBusy, context } from '../host'
import { lang, expert, t } from '../preferences'
import { slots, addRecipe, type DocumentState, type Draft, type Page } from './model'

const props = defineProps<{project:DocumentState; draft:Draft; page:Page; busy:boolean; imported:boolean}>()
const {project,draft,page,busy}=toRefs(props)
const emit=defineEmits<{refresh:[]; restore:[]; status:[value:string]}>()
const current=defineModel<string>('current',{required:true})
const pageSearch=defineModel<string>('search',{required:true})
const query = ref('')
const recipe = ref('')
const results = computed(() => {
  const q = query.value.trim().toLowerCase()
  return project.value?.library.recipes.filter(item => [item.id,item.title.zh,item.title.en,...item.tags]
    .some(text => text.toLowerCase().includes(q))) ?? []
})
// A filtered-out choice is no longer eligible, even after clearing the filter.
watch(results,items=>{
  if(!items.some(item=>item.id===recipe.value)) recipe.value=''
},{flush:'sync'})
const chosenRecipe=computed(()=>results.value.find(item=>item.id===recipe.value))
const recipeProblem=computed(()=>{
  if(!results.value.length)return t('没有匹配的配方，请修改搜索词。','No recipes match. Try another search.')
  const item=chosenRecipe.value, model=draft.value
  if(!item || !model)return t('请选择要添加的配方。','Choose a recipe to add.')
  if(project.value?.readOnly || workspace.value?.readOnly)return t('项目只读，不能添加页面。','Read-only project. Pages cannot be added.')
  if(!item.pages.length)return t('该配方没有页面。','This recipe has no pages.')
  const total=model.pages.length+item.pages.length
  if(total>100)return t('添加后共 '+total+' 页，超过 100 页上限。请改选较小的配方。',
    'This would bring the total to '+total+' pages. Choose a smaller recipe to stay within 100.')
  const available=new Set(project.value?.library.components.map(c=>c.id))
  for(const p of item.pages){
    const missing=[...slots(p),...p.overlays].find(block=>block.component && !available.has(block.component))
    if(missing)return t('当前项目缺少组件 '+missing.component+'，请先补齐或选择其他配方。',
      'Missing component: '+missing.component+'. Provide it first or choose another recipe.')
  }
  return ''
})
const pending = computed(() => workspace.value?.bindingPending?.length ?? 0)
const map=ref<HTMLElement>()
const siteSearch=ref<HTMLInputElement>()
const records=computed(()=>new Map(workspace.value?.pages.map(item=>[item.id,item])))
const pageRecord=computed(()=>records.value.get(current.value))
const pageView=computed(()=>pageRecord.value?.view || (context.value?.page===current.value ? context.value.view : ''))
const listed=computed(()=>{
  const q=pageSearch.value.toLowerCase().trim().replaceAll('\\','/')
  return draft.value?.pages.filter(item=>[item.title,item.id,records.value.get(item.id)?.view,project.value.routes[item.id],records.value.get(item.id)?.route]
    .join(' ').toLowerCase().includes(q)) ?? []
})
function planPage() {
  const button=map.value?.closest('.studio')?.querySelector<HTMLButtonElement>('[data-design-new]')
  button?.click()
  button?.focus({preventScroll:true})
  button?.scrollIntoView({block:'center'})
}
function pageLabel(entry:Page) {
  const duplicate=draft.value.pages.some(p=>p.title===entry.title && p.id!==entry.id)
  return duplicate ? entry.title+' · '+(records.value.get(entry.id)?.view || entry.id) : entry.title
}
function chooseMatch(e:KeyboardEvent) {
  if (!e.isComposing && listed.value.length===1) current.value=listed.value[0]!.id
}
onActivated(async ()=>{
  await nextTick()
  if(!listed.value.some(p=>p.id===current.value))pageSearch.value=''
})
watch(project,()=>{recipe.value=''})
const thisPending=computed(()=>!!pageView.value && !!workspace.value?.bindingPending?.includes(pageView.value))
const copyResult=ref<'copied'|'manual'>()
const bindingRequest=computed(()=>{
  if (!pageRecord.value || !pageView.value || !thisPending.value) return ''
  const id=current.value
  return [
    t('请从当前受管项目根目录运行，只核对此页的 UI-Manager 布局绑定。','Run from the managed project root. Check the UI-Manager layout binding only for this page.'),
    id+' · '+pageView.value,
    'ui-manager context --page '+id+' --json',
    t('先检查实际路由、已有插槽和本地修改。生成或改动前先说明范围并请求确认。','Verify the router, existing slots and local edits first. Explain scope and request approval before generating or editing.'),
    'ui-manager binding status --page '+id+' --workspace-dir . --json',
    t('仅在确实缺失时，将现有内容接入命名插槽 content，保留业务逻辑，不手改生成文件：','Only if missing, bind existing content to the named content slot. Preserve business logic. Do not hand-edit generated files: ')+'src/ui-gen/'+id+'.layout.vue',
    'ui-manager check --page '+id+' --json',
    t('复核本页绑定，另报项目级问题和未验证的运行效果。仅在我另行批准后执行 ui-manager build --json 更新构建记录。不要提交。','Recheck this page. Report project issues and untested runtime behavior separately. Run ui-manager build --json only after separate approval to update the build record. Do not commit.'),
  ].join('\n')
})
watch(bindingRequest,()=>{copyResult.value=undefined})
async function copyBinding(){
  const value=bindingRequest.value
  if(!value) return
  try {await navigator.clipboard.writeText(value); if(bindingRequest.value===value)copyResult.value='copied'}
  catch {if(bindingRequest.value===value)copyResult.value='manual'}
}
function add() {
  const item = chosenRecipe.value
  if (!busy.value && !recipeProblem.value && item && draft.value) {
    pageSearch.value=''
    current.value = addRecipe(draft.value,item.pages) ?? current.value
    recipe.value=''
    emit('status',t('已添加到草稿，视图绑定需另行完成。','Draft pages added. View bindings are still required.'))
  }
}
const pageCommand = computed(() => {
    const id = page.value?.id
    if (!expert.value || !id || !workspace.value?.pages.some(p => p.id===id)) return ''
    return [
      t('有终端时，使用 UI-Manager CLI + Skill，从项目根目录读取当前页：','With a terminal, use UI-Manager CLI + Skill to read the current page from the project root:'),
      'ui-manager context --page ' + id + ' --json',
      t('仅在没有终端时，改用本项目的 MCP stdio 调用 context。workspaceDir 为项目根目录绝对路径，pageId 为 ', 'Only without a terminal, use context via this project’s MCP stdio instead. Set workspaceDir to the absolute project root and pageId to ') + id,
    ].join('\n')
})
const commandFeedback = ref<'copied'|'manual'>()
const manualCommand = ref<HTMLTextAreaElement>()
let copyToken = 0
function clearCommand() {
  copyToken++
  commandFeedback.value = undefined
}
watch([pageCommand, () => workspace.value?.id, () => workspace.value?.revision], clearCommand, {flush:'sync'})
onDeactivated(clearCommand)
onBeforeUnmount(clearCommand)
async function handoff(event:MouseEvent) {
  const value = pageCommand.value
  if (!value || busy.value) return
  const opener = event.currentTarget
  const token = ++copyToken
  commandFeedback.value = undefined
  try {
    await navigator.clipboard.writeText(value)
    if (token===copyToken) commandFeedback.value = 'copied'
  } catch {
    if (token!==copyToken) return
    commandFeedback.value = 'manual'
    await nextTick()
    if (token===copyToken && document.activeElement===opener) {
      manualCommand.value?.focus()
      manualCommand.value?.select()
    }
  }
}
</script>

<template>
  <UiCard class="studio-panel page-map">
    <div ref="map" class="tree-controls">
      <h2 :title="project.shell">{{ t('站点地图','Site map') }}</h2>
      <template v-if="draft.pages.length>8">
        <small role="status" class="page-count">{{pageSearch.trim()
          ? t('匹配 '+listed.length+' 页',listed.length+(listed.length===1?' match':' matches'))
          : t('共 '+draft.pages.length+' 页',draft.pages.length+' pages')}}</small>
        <input type="search" ref="siteSearch" v-model="pageSearch" data-studio-filter @keydown.enter="chooseMatch"
          :aria-label="t('筛选站点页面','Filter site pages')" :placeholder="t('页面、路径或 ID','Page, path or ID')">
        <StudioPages v-if="listed.length" v-model="current" :pages="listed" :routes="project.routes"/>
        <span v-else>{{t('没有匹配页，当前编辑页未变。','No match. Your active page is unchanged.')}}</span>
        <button type="button" v-if="pageSearch" @click="pageSearch='';siteSearch?.focus()">{{t('清空筛选','Clear filter')}}</button>
      </template>
      <UiToolbar v-else class="studio-line" orientation="vertical" :label="t('选择页面','Choose a page')">
        <button v-for="entry in draft.pages" :key="entry.id" type="button"
          :aria-current="page.id===entry.id ? 'page':undefined" @click="current=entry.id">
          {{ entry.parentPageId ? '↳ ' : '' }}{{ pageLabel(entry) }}
        </button>
      </UiToolbar>
      <button v-if="pageCommand" type="button" :disabled="busy" @click="handoff">{{ t('复制交接指令','Copy page command') }}</button>
    </div>
    <p v-if="commandFeedback==='copied'" role="status">{{ t('已复制页面交接指令。','Page command copied.') }}</p>
    <template v-if="commandFeedback==='manual'">
      <p role="status" id="command-hint">{{t('剪贴板不可用。请手动复制下方指令，草稿未改动。','Clipboard unavailable. Copy the command below manually. Your draft is unchanged.')}}</p>
      <textarea ref="manualCommand" data-page-handoff readonly rows="6" :value="pageCommand" spellcheck="false"
        :aria-label="t('页面交接指令','Page command')" aria-describedby="command-hint"></textarea>
    </template>
    <p class="active-path" data-current-view>{{t('当前编辑','Editing')}} · <bdi>{{pageView || page.id}}</bdi></p>
    <div v-if="project.library.recipes.length || project.saved || pageRecord?.imported" class="tree-controls">
      <h2 v-if="project.library.recipes.length || pageRecord?.imported" tabindex="-1" data-plan-pages>{{ t('配方与规划新页','Recipes & new pages') }}</h2>
      <button v-if="pageRecord?.imported" type="button" @click="planPage">{{t('规划新页','Plan a page')}}</button>
      <template v-if="project.library.recipes.length">
        <input v-model="query" type="search" :aria-label="t('搜索配方','Search recipes')" :placeholder="t('配方、标签或 ID','Recipe, tag or ID')">
        <select v-model="recipe" :disabled="!results.length" aria-describedby="recipe-hint" :aria-label="t('选择配方','Select recipe')">
          <option disabled value="">{{ t('选择配方','Select recipe') }}</option>
          <option v-for="item in results" :key="item.id" :value="item.id">
            {{ item.title[lang] }}{{ item.title[lang]===item.id ? '' : ' · '+item.id }} · {{ t(item.pages.length+' 页',item.pages.length===1?'1 page':item.pages.length+' pages') }}
          </option>
        </select>
        <UiButton variant="secondary" :disabled="!!recipeProblem || busy" aria-describedby="recipe-hint" @click="add">{{ t('从配方添加页面','Add recipe pages') }}</UiButton>
      </template>
      <UiButton v-if="project.saved" variant="secondary" :disabled="busy" aria-haspopup="dialog" @click="emit('restore')">{{ t('载入本地草稿','Load local draft') }}</UiButton>
    </div>
    <small v-if="project.library.recipes.length" id="recipe-hint" role="status" class="active-path">
      {{ recipeProblem || t('将向草稿追加 '+chosenRecipe?.pages.length+' 页，需另行绑定视图。','Adds '+chosenRecipe?.pages.length+' draft pages. View binding is separate.') }}
    </small>
    <section v-if="imported || pageRecord?.imported" class="binding-guide" data-binding-guide>
      <strong data-studio-pending>
        <template v-if="workspace?.bindingStatus==='pending'">{{t('构建记录：','Build record: ')}}{{pending}} {{t('页待核实，共','pending of')}} {{workspace.pages.length}} {{t('页','pages')}}</template>
        <template v-else-if="workspace?.bindingStatus==='confirmed'">{{t('构建记录已核实全部导入页。','Build record confirms all imported pages.')}}</template>
        <template v-else>{{t('暂无匹配的构建记录。','No matching build record.')}}</template>
      </strong>
      <BindingStatus v-if="pageRecord && pageView && workspace?.target==='vue3' && !workspace.readOnly" :id="pageRecord.id" :view="pageView"/>
      <details>
        <summary>{{t('了解绑定与预览','About bindings and preview')}}</summary>
        <p v-if="workspace?.bindingStatus==='confirmed'">{{t('仅代表构建时的静态检查。','This reflects static checks at build time only.')}}</p>
        <p v-if="thisPending">{{t('画布是结构占位，不是运行中的页面。content 表示现有页面内容的插槽，不会自动拆成业务区块。','This is a structure placeholder, not the running page. The content slot holds the existing view. It does not split business components automatically.')}}</p>
        <p v-else-if="workspace?.bindingStatus==='pending'">{{t('待处理列表中没有当前页。其他页面的状态仍可能影响整项目同步。','This page is not listed as pending. Other pages may affect project-wide changes.')}}</p>
        <p v-if="imported">{{t('需要调整绑定时，可让开发助手先给出差异。获准构建后刷新记录，再审阅布局差异并确认同步。','Ask your developer to show a diff before changing bindings. After an approved build, refresh the record, review layout changes and confirm sync.')}}</p>
      </details>
      <div class="studio-line">
        <button type="button" v-if="bindingRequest" data-binding-copy @click="copyBinding">{{t('复制本页绑定说明','Copy binding instructions')}}</button>
        <RouterLink to="/connect">{{t('查看项目诊断','Workspace checks')}}</RouterLink>
        <button type="button" :disabled="busy || statusBusy" data-binding-refresh @click="emit('refresh')">{{t('刷新构建记录','Refresh build record')}}</button>
        <RouterLink v-if="pageRecord" to="/review">{{t('预览已保存结构','Preview saved structure')}}</RouterLink>
      </div>
      <p v-if="copyResult==='copied'" role="status">{{t('已复制，粘贴给开发助手即可。未发送或写入。','Copied. Paste into your coding assistant. Nothing sent or written.')}}</p>
      <pre v-if="copyResult==='manual'">{{bindingRequest}}</pre>
    </section>
  </UiCard>
</template>

<style scoped>
.binding-guide {
  font-size:.85rem;line-height:1.55;display:grid;gap:.3rem;scroll-margin-top:4rem;
  padding-block-start:.65rem;border-block-start:1px solid var(--ui-border-subtle); grid-template-columns:minmax(0,1fr)
}
.active-path,.binding-guide pre {white-space:pre-wrap;overflow-wrap:anywhere;font-size:.82rem}
.page-map :is(select,input) {max-inline-size:100%;min-inline-size:0}
.page-map select {text-overflow:ellipsis}
.page-map [data-page-handoff] {
  box-sizing:border-box; inline-size:100%; min-inline-size:0; resize:vertical; padding:.625rem;
  border:1px solid var(--ui-border-subtle); border-radius:.5rem; background:var(--ui-bg-surface);
  color:var(--ui-text-primary); font:inherit; overflow-wrap:anywhere
}
.page-count {color:var(--ui-text-secondary);font-variant-numeric:tabular-nums}
.binding-guide .studio-line {margin-top:.25rem}
.binding-guide a {color:var(--ui-brand)}
.tree-controls {display:grid; grid-template-columns:minmax(0,1fr); gap:.5rem}
.tree-controls button:not(.uic) {inline-size:100%;text-align:start}
.tree-controls + .active-path {margin:0}
</style>
