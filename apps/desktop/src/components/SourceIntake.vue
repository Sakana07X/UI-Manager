<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue'
import {UiButton} from '@ui-manager/components'
import {t} from '../preferences'
import {native, project, writing, choosing, dirty} from '../host'
import {assetRevision,cancelStage,explain,intake,target,validPreview,type Entry,type Preview,type Result,type Scope,type Target} from '../assetBridge'
import {cleanupNote,libraryRevision,openLicenses,validBatch,validNotice,type Batch,type BatchReceipt} from '../assetBridge'
import BatchIntakeReview from './intake/BatchIntakeReview.vue'
import ToolIcon from './ToolIcon.vue'

const props=defineProps<{scope:Scope;iconsOnly?:boolean;fromGlobal?:Entry}>()
const emit=defineEmits<{admitted:[result:Result];batchAdmitted:[result:BatchReceipt]}>()
const name=ref('')
const author=ref('')
const license=ref('')
const notice=ref('')
const approved=ref(false)
const pending=ref(false)
const reporting=ref('')
const failed=ref('')
const copied=ref(false)
const selection=shallowRef<Preview|Batch>()
const preview=computed(()=>selection.value && !('items' in selection.value)?selection.value:undefined)
const batch=computed(()=>selection.value && 'items' in selection.value?selection.value:undefined)
const title=ref<HTMLElement>()
const nameField=ref<HTMLInputElement>()
let endpoint:Target|undefined
let generation=0
let committing=false
const allowed=computed(()=>!!native && !choosing.value && !writing.value &&
  (props.scope==='global' || (!!project.value?.ready && !dirty.value)))
const localPath=/(?:\b[a-z]:[\\/]|\\|(?:^|\s)\/\S|file:\/)/i
const valid=computed(()=>(!name.value || /^[a-z][a-z0-9-]{0,95}$/.test(name.value)) && !!author.value.trim() &&
  author.value.length<=256 && !/[<>\u0000-\u001f\u007f]/.test(author.value) && !localPath.test(author.value) &&
  (license.value==='owned' || validNotice(license.value,author.value.trim(),notice.value)))
const statusLabels=computed(()=>({
  ready:t('可收录','Ready for review'),duplicate:t('已有相同内容','Already present'),
  conflict:t('存在冲突，不能覆盖','Conflict. Existing asset preserved.'),
  'material-only':t('仅暂存资料，需另选候选文件','Staged material only. Select a candidate file.'),
}))
function discard() {
  ++generation
  const old=selection.value
  const destination=endpoint
  selection.value=undefined
  endpoint=undefined
  pending.value=false
  approved.value=false
  copied.value=false
  if (old && destination && !committing) void cancelStage(destination,old.review,'items' in old).catch(()=>{})
}
onBeforeUnmount(discard)
watch(license,()=>{notice.value=''})
watch([()=>props.scope,()=>project.value?.id],discard,{flush:'sync'})
onMounted(()=>{if(props.fromGlobal)void choose()})
function pick(current:Target,candidate:boolean,folder?:boolean) {
  const origin=props.fromGlobal
  if (origin) return intake<Preview>('intake_copy',current,{id:origin.id,kind:origin.kind,sha256:origin.sha256})
  if (candidate) return intake<Preview|null>('intake_candidate',current,{review:preview.value!.review})
  const choice={name:name.value,author:author.value.trim(),license:license.value,
    ...(license.value==='owned'?{}:{notice:notice.value})}
  return folder===undefined ? intake<Preview|null>('intake_choose',current,choice)
    : intake<Batch|null>('intake_choose_batch',current,{folder,choice})
}
function validSelection(response:Preview|Batch,scope:Scope,multiple:boolean) {
  const origin=props.fromGlobal
  if ('items' in response) return multiple && validBatch(response,scope) &&
    response.items.every(row=>!/[\\/]/.test(row.id+row.kind))
  return !multiple && validPreview(response,scope) &&
    !/[\\/]/.test(response.fileName+response.id+response.kind) && !localPath.test(response.author) &&
    response.rows.every(row=>!/(^\/|\\|:|(?:^|\/)\.\.(?:\/|$))/.test(row.path)) &&
    (!origin || (response.copiedFrom==='global' && response.id===origin.id && response.kind===origin.kind)) &&
    (!props.iconsOnly || response.id.startsWith('custom:'))
}
async function choose(candidate=false,folder?:boolean) {
  const origin=props.fromGlobal
  if (!allowed.value || pending.value) return
  if (origin ? (!origin.copyable || origin.scope!=='global' || props.scope!=='project' || candidate) : !valid.value) return
  if (candidate ? preview.value?.status!=='material-only' : !!selection.value) return
  const current=target(props.scope)
  const request=++generation
  pending.value=true
  reporting.value=failed.value=''
  try {
    const response=await pick(current,candidate,folder)
    const multiple=folder!==undefined
    if (request!==generation && response) void cancelStage(current,response.review,multiple).catch(()=>{})
    if (request!==generation) return
    if (!response) {reporting.value=t('已取消文件选择。','File selection cancelled.');return}
    const accepted=validSelection(response,current.scope,multiple)
    if (!accepted && response.review) await cancelStage(current,response.review,multiple)
    if (!accepted) {
      failed.value=props.iconsOnly?t('此处仅接收自定义 SVG，其余文件请从「私有库与来源」导入。','Use Private library & sources for formats other than SVG.'):explain('INVALID')
      return
    }
    endpoint=current
    selection.value=response
    copied.value=approved.value=false
    await nextTick()
    title.value?.focus()
  } catch(error) { if(request===generation) failed.value=explain(error) }
  finally { if(request===generation) pending.value=false }
}
async function save(current:Target,item:Preview|Batch,request:number) {
  if ('items' in item) {
    const result=await intake<BatchReceipt>('intake_commit_batch',current,{review:item.review,approved:true})
    if(result.scope!==current.scope || !Array.isArray(result.added) || !Array.isArray(result.failed))throw Error('INVALID')
    if(result.added.length)changed(current)
    if(request===generation)emit('batchAdmitted',result)
    return
  }
  const result=await intake<Result>('intake_commit',current,{review:item.review})
  if (!['committed','duplicate'].includes(result.status) || result.scope!==current.scope || result.id!==item.id)
    throw Error('Invalid receipt')
  if(result.status==='committed')changed(current)
  if(request!==generation)return
  reporting.value=(result.status==='committed' ? t('已收录：','Added: ') : t('已存在：','Already present: '))+result.id+cleanupNote(result)
  emit('admitted',result)
}
function changed(current:Target) {
  libraryRevision.value++
  if(current.scope==='project')assetRevision.value++
}
async function cancel(current:Target,item:Preview|Batch,request:number) {
  const result=await cancelStage(current,item.review,'items' in item)
  if (request!==generation) return
  if (result.status!=='cancelled') throw Error('Invalid receipt')
  reporting.value=t('已取消暂存，原有资产未改变。','Staging cancelled. Existing assets are unchanged.')
}
async function act(commit:boolean) {
  const current=endpoint
  const item=selection.value
  if (!current || !item || pending.value || writing.value) return
  const ready='items' in item?item.items.some(row=>row.status==='ready'):item.status==='ready'
  if (commit && (!allowed.value || !ready || !approved.value)) return
  const request=++generation
  failed.value=''
  reporting.value=''
  pending.value=true
  if (commit) {writing.value=true;committing=true}
  try {
    if (commit) await save(current,item,request)
    else await cancel(current,item,request)
    if(request!==generation)return
    selection.value=undefined
    endpoint=undefined
    approved.value=false
    if(commit){name.value='';author.value='';notice.value='';license.value=''}
  } catch(error) {
    if(request!==generation && commit)void cancelStage(current,item.review,'items' in item).catch(()=>{})
    if(request!==generation)return
    approved.value=false
    failed.value=explain(error)
    if (/STALE|INVALID_SESSION|INVALID_STAGE/.test(String(error))) {
      committing=false
      discard()
    }
  } finally {
    if (commit) {committing=false;writing.value=false}
    if(request===generation)await focusNext(request)
  }
}
async function focusNext(request:number) {
  pending.value=false
  await nextTick()
  if(request===generation && !selection.value)nameField.value?.focus()
}
async function copyMaterial(){
  const item=preview.value
  if(!item?.material) return
  const request=generation
  try {
    await navigator.clipboard.writeText(item.handoff ?? item.material)
    if (request===generation) copied.value=true
  } catch { if (request===generation) failed.value=t('请手动选择上方文本。','Select the text above manually.') }
}
</script>
<template>
  <section class="intake" :aria-busy="pending">
    <p v-if="scope==='project' && dirty" role="status">{{t('请先同步或放弃编排草稿，再导入项目资产。','Sync or discard your Studio draft before importing project assets.')}}</p>
    <p v-if="fromGlobal">{{t('全局私有库','Global library')}} · {{fromGlobal.id}} → {{project?.name}}</p>
    <div v-if="!preview && fromGlobal">
      <p v-if="pending" role="status">{{t('正在核对来源和项目冲突…','Checking provenance and project conflicts…')}}</p>
      <UiButton v-else-if="failed" variant="secondary" :disabled="!allowed" @click="choose()">{{t('重新预审','Review again')}}</UiButton>
    </div>
    <BatchIntakeReview v-else-if="batch" v-model:approved="approved" :batch="batch" :author="author"
      :license="license" :pending="pending" :allowed="allowed" @finish="act"/>
    <template v-else-if="!preview">
      <p v-if="iconsOnly">{{t('选择不超过 1 MiB 的本地 SVG。清洗成功且经确认后，才会写入项目。','Choose a local SVG up to 1 MiB. It must pass sanitization and confirmation before writing.') }}</p>
      <p v-else>
        {{scope==='project'?'.svg · ':''}}.css · .hex · .json · .md · .txt · .html · .vue
        <br>{{t('仅本地处理 UTF-8 文件，每个最多 1 MiB。每批限 20 个、合计 10 MiB，文件夹最多深入 3 层。','Local UTF-8 files only. Up to 1 MiB each, 20 files and 10 MiB per batch, 3 subfolder levels.')}}
      </p>
      <label>{{iconsOnly?t('资产名称','Asset name'):t('资产名称（批量时为可选前缀）','Asset name (optional batch prefix)')}}
        <input ref="nameField" v-model.trim="name" data-intake-name maxlength="96" :disabled="pending" autocomplete="off" spellcheck="false"
          :placeholder="t('小写字母开头，可含数字和连字符','Lowercase letters, digits and hyphens')">
      </label>
      <label>{{t('作者或权利人','Author or rights holder')}}
        <input v-model="author" data-intake-author maxlength="256" :disabled="pending" autocomplete="off">
        <span v-if="localPath.test(author)" role="alert">{{t('请填写署名，不要包含本机路径。','Use an author name without a local path.')}}</span>
      </label>
      <label>{{t('使用依据','Permission')}}
        <select v-model="license" data-intake-license :disabled="pending">
          <option value="" disabled>{{t('请选择','Choose a license')}}</option>
          <option value="owned">{{t('拥有权利，仅私用','Owned · private use')}}</option>
          <option v-for="id in openLicenses" :key="id" :value="id">{{id}}</option>
        </select>
      </label>
      <label v-if="license && license!=='owned'">{{t('粘贴含上述署名的完整许可（限 64 KiB）','Full license with attribution (64 KiB max)')}}
        <textarea v-model="notice" data-intake-notice rows="4" maxlength="65536" :disabled="pending"/>
      </label>
      <div v-if="!iconsOnly" class="actions">
        <UiButton data-intake-files :disabled="!valid || pending || !allowed" @click="choose(false,false)">{{t('选择多个文件','Choose files')}}</UiButton>
        <UiButton data-intake-folder :disabled="!valid || pending || !allowed" @click="choose(false,true)"><ToolIcon name="folder" />{{t('选择本地文件夹','Choose folder')}}</UiButton>
      </div>
      <UiButton data-intake-choose :variant="iconsOnly?'primary':'secondary'" :disabled="!name || !valid || pending || !allowed" @click="choose()">
        {{t('选择单个文件并预审','Choose one file and review')}}
      </UiButton>
    </template>
    <template v-else>
      <section data-intake-preview :data-status="preview.status">
        <h3 ref="title" tabindex="-1">{{statusLabels[preview.status]}}</h3>
        <dl>
          <dt>{{t('来源','Source')}}</dt><dd>{{preview.fileName}} · {{preview.sizeBytes}} B</dd>
          <dt>{{t('目标','Target')}}</dt><dd>{{scope==='project'?project?.name:t('全局私有库','Global private library')}}</dd>
          <dt>{{t('资产','Asset')}}</dt><dd>{{preview.kind}} · {{preview.id}}</dd>
          <dt>{{t('许可','License')}}</dt><dd>{{preview.author}} · {{preview.license}}</dd>
          <dt>SHA-256</dt><dd><code>{{preview.digest}}</code></dd>
        </dl>
        <ul v-if="preview.rows.length">
          <li v-for="row in preview.rows" :key="row.path">
            <strong>{{row.status}}</strong> · <code>{{row.path}}</code>
            <span v-if="row.version"> {{row.previousVersion?row.previousVersion+' → ':''}}{{row.version}}</span>
          </li>
        </ul>
        <section v-if="preview.candidate">
          <h3>{{t('候选内容 · JSON','Candidate · JSON')}}</h3>
          <pre tabindex="0">{{JSON.stringify(preview.candidate,null,2)}}</pre>
        </section>
        <template v-if="preview.status==='material-only'">
          <p>{{t('以下为清洗后的资料，不会自动发送。仅在允许共享时手动交给开发助手，再选择返回的 JSON 候选。','Sanitized text below. Nothing is sent. Share manually only with permission, then select the JSON candidate.') }}</p>
          <pre tabindex="0">{{preview.handoff ?? preview.material}}</pre>
          <UiButton v-if="preview.material" variant="secondary" :disabled="pending" @click="copyMaterial">{{t('复制所示资料与说明','Copy displayed material and instructions')}}</UiButton>
          <span v-if="copied" role="status">{{t('已复制，未发送。','Copied, not sent.')}}</span>
        </template>
      </section>
      <label v-if="preview.status==='ready'" class="acknowledge">
        <input type="checkbox" v-model="approved" data-intake-approved :disabled="pending">
        {{t('已核对来源、使用权限和写入范围','I reviewed attribution, usage rights and destination')}}
      </label>
      <div class="actions">
        <UiButton variant="secondary" data-intake-cancel :disabled="pending || writing" @click="act(false)">{{t('取消暂存','Cancel staging')}}</UiButton>
        <UiButton v-if="preview.status==='ready'" data-intake-commit :disabled="!approved || pending || !allowed" @click="act(true)">{{t('确认收录','Confirm import')}}</UiButton>
        <UiButton v-if="preview.status==='material-only'" data-intake-candidate :disabled="pending || !allowed" @click="choose(true)">{{t('选择 JSON 候选','Select JSON candidate')}}</UiButton>
      </div>
    </template>
    <p v-if="pending || reporting" role="status">{{pending?t('等待本机处理…','Waiting for the desktop…'):reporting}}</p>
    <p v-if="failed" role="alert">{{failed}}</p>
  </section>
</template>
<style scoped>
.intake { display:grid; gap:.75rem; font-size:.8125rem; min-inline-size:0; overflow-wrap:anywhere }
.intake label { display:grid; gap:.25rem; font-weight:550 }
.intake :is(input:not([type=checkbox]),select,textarea) { width:100%; padding:.475rem .65rem; background:var(--ui-bg-surface); color:inherit; border:1px solid var(--ui-border-default); border-radius:.4rem }
.intake p { margin:0; color:var(--ui-text-secondary) }
.intake p[role=alert] { color:var(--ui-danger) }
.intake dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:.4rem .75rem; align-items:baseline; margin-top:.65rem }
.intake dd { display:block; font-weight:500 }
.intake code { font:.75rem/1.5 var(--ui-mono) }
.intake ul { padding-inline-start:1.25rem; max-block-size:18dvh; overflow-y:auto }
.intake pre { padding:.75rem; background:var(--ui-bg-subtle); max-height:13rem; overflow:auto; white-space:pre-wrap; margin:.75rem 0 }
.intake label.acknowledge { display:flex; align-items:center; gap:.5rem }
.intake .actions { gap:.5rem }
.intake button { justify-self:start }
@supports (appearance:base-select) and selector(select::picker(select)) {
  @media (forced-colors:none) and (pointer:fine) {
    select,select::picker(select) { appearance:base-select }
    select { align-items:center; justify-content:space-between }
    select::picker(select) { border:1px solid var(--ui-border-default); background:var(--ui-bg-elevated);
      color:var(--ui-text-primary); font:inherit; border-radius:var(--ui-control-radius); padding:.3rem }
    option { padding:.5rem }
    option:hover,option:checked { background:var(--accent-wash); color:var(--ui-brand) }
    option:focus-visible { outline-offset:-2px }
  }
}
</style>
