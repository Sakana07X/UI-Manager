<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue'
import {UiButton} from '@ui-manager/components'
import {t} from '../preferences'
import {native, project, writing, choosing, dirty} from '../host'
import {assetRevision,cancelStage,explain,intake,target,validPreview,type Entry,type Preview,type Result,type Scope,type Target} from '../assetBridge'
import ToolIcon from './ToolIcon.vue'

const props=defineProps<{scope:Scope;iconsOnly?:boolean;fromGlobal?:Entry}>()
const emit=defineEmits<{admitted:[result:Result]}>()
const name=ref('')
const author=ref('')
const license=ref('')
const notice=ref('')
const approved=ref(false)
const pending=ref(false)
const reporting=ref('')
const failed=ref('')
const copied=ref(false)
const preview=shallowRef<Preview>()
const title=ref<HTMLElement>()
const nameField=ref<HTMLInputElement>()
let endpoint:Target|undefined
let generation=0
let committing=false
const allowed=computed(()=>!!native && !choosing.value && !writing.value &&
  (props.scope==='global' || (!!project.value?.ready && !dirty.value)))
const valid=computed(()=>/^[a-z][a-z0-9-]{0,95}$/.test(name.value) && !!author.value.trim() &&
  author.value.length<=256 && !/[<>\u0000-\u001f\u007f]/.test(author.value) &&
  (license.value==='owned' || (license.value==='MIT' && !!notice.value.trim() &&
   new TextEncoder().encode(notice.value).length<=65536)))
const statusLabels=computed(()=>({
  ready:t('可收录','Ready for review'),duplicate:t('已有相同内容','Already present'),
  conflict:t('存在冲突，不能覆盖','Conflict. Existing asset preserved.'),
  'material-only':t('仅暂存资料，需另选候选文件','Staged material only. Select a candidate file.'),
}))
function discard() {
  ++generation
  const old=preview.value
  const destination=endpoint
  preview.value=undefined
  endpoint=undefined
  pending.value=false
  approved.value=false
  copied.value=false
  if (old && destination && !committing) void cancelStage(destination,old.review).catch(()=>{})
}
onBeforeUnmount(discard)
watch([()=>props.scope,()=>project.value?.id],discard,{flush:'sync'})
onMounted(()=>{if(props.fromGlobal)void choose()})
async function choose(candidate=false) {
  const origin=props.fromGlobal
  if (!allowed.value || pending.value) return
  if (origin ? (!origin.copyable || origin.scope!=='global' || props.scope!=='project' || candidate) : !valid.value) return
  const before=preview.value
  if (candidate ? before?.status!=='material-only' : !!before) return
  const current=target(props.scope)
  const request=++generation
  pending.value=true
  reporting.value=''
  failed.value=''
  try {
    const response=origin
      ? await intake<Preview>('intake_copy',current,{id:origin.id,kind:origin.kind,sha256:origin.sha256})
      : candidate
      ? await intake<Preview|null>('intake_candidate',current,{review:before!.review})
      : await intake<Preview|null>('intake_choose',current,{
          name:name.value,author:author.value.trim(),license:license.value,
          ...(license.value==='MIT'?{notice:notice.value}:{})})
    if (request!==generation) {
      if (response?.review) void cancelStage(current,response.review).catch(()=>{})
      return
    }
    if (!response) {reporting.value=t('已取消文件选择。','File selection cancelled.');return}
    if (!validPreview(response,current.scope) ||
      (origin && (response.copiedFrom!=='global' || response.id!==origin.id || response.kind!==origin.kind)) ||
      (props.iconsOnly && !response.id.startsWith('custom:'))) {
      if (response.review) await cancelStage(current,response.review)
      failed.value=props.iconsOnly?t('此处仅接收自定义 SVG，其余文件请从设置导入。','Only project SVGs belong here. Use Settings for other formats.'):explain('INVALID')
      return
    }
    endpoint=current
    preview.value=response
    copied.value=false
    approved.value=false
    await nextTick()
    title.value?.focus()
  } catch(error) { if(request===generation) failed.value=explain(error) }
  finally { if(request===generation) pending.value=false }
}
async function act(commit:boolean) {
  const current=endpoint
  const item=preview.value
  if (!current || !item || pending.value || writing.value) return
  if (commit && (!allowed.value || item.status!=='ready' || !approved.value)) return
  const request=++generation
  failed.value=''
  reporting.value=''
  pending.value=true
  if (commit) {writing.value=true;committing=true}
  try {
    if (commit) {
      const result=await intake<Result>('intake_commit',current,{review:item.review})
      if (request!==generation) return
      if (!['committed','duplicate'].includes(result.status) || result.scope!==current.scope || result.id!==item.id)
        throw Error('Invalid receipt')
      reporting.value=(result.status==='committed' ? t('已收录：','Added: ') : t('已存在：','Already present: '))+result.id
      if(current.scope==='project' && result.status==='committed')assetRevision.value++
      emit('admitted',result)
    } else {
      const result=await cancelStage(current,item.review)
      if (request!==generation) return
      if (result.status!=='cancelled') throw Error('Invalid receipt')
      reporting.value=t('已取消暂存，原有资产未改变。','Staging cancelled. Existing assets are unchanged.')
    }
    preview.value=undefined
    endpoint=undefined
    approved.value=false
    if(commit){name.value='';author.value='';notice.value='';license.value=''}
  } catch(error) {
    if(request===generation){
      approved.value=false
      failed.value=explain(error)
      if (/STALE|INVALID_SESSION|INVALID_STAGE/.test(String(error))) {
        preview.value=undefined;endpoint=undefined
      }
    }
  } finally {
    if (commit) {committing=false;writing.value=false}
    if(request===generation) {pending.value=false;await nextTick();if (!preview.value) nameField.value?.focus()}
  }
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
    <template v-else-if="!preview">
      <p v-if="iconsOnly">{{t('选择不超过 1 MiB 的本地 SVG。清洗成功且经确认后，才会写入项目。','Choose a local SVG up to 1 MiB. It must pass sanitization and confirmation before writing.') }}</p>
      <p v-else>
        {{scope==='project'?'.svg · ':''}}.css · .hex · .json · .md · .txt · .html · .vue
        <br>{{t('单个 UTF-8 文件，最多 1 MiB。文本只作资料，不执行、不上传。','One UTF-8 file up to 1 MiB. Text is neither executed nor uploaded.')}}
      </p>
      <label>{{t('资产名称','Asset name')}}
        <input ref="nameField" v-model.trim="name" data-intake-name maxlength="96" :disabled="pending" autocomplete="off" spellcheck="false"
          :placeholder="t('小写字母开头，可含数字和连字符','Lowercase letters, digits and hyphens')">
      </label>
      <label>{{t('作者或权利人','Author or rights holder')}}
        <input v-model="author" data-intake-author maxlength="256" :disabled="pending" autocomplete="off">
      </label>
      <label>{{t('使用依据','Permission')}}
        <select v-model="license" data-intake-license :disabled="pending">
          <option value="" disabled>{{t('请选择','Choose a license')}}</option>
          <option value="owned">{{t('拥有权利，仅私用','Owned · private use')}}</option>
          <option value="MIT">MIT</option>
        </select>
      </label>
      <label v-if="license==='MIT'">{{t('粘贴含署名的完整 MIT 许可（限 64 KiB）','Full MIT notice including copyright (64 KiB max)')}}
        <textarea v-model="notice" data-intake-notice rows="4" maxlength="65536" :disabled="pending"/>
      </label>
      <UiButton data-intake-choose :disabled="!valid || pending || !allowed" @click="choose()">
        <ToolIcon name="folder" />{{t('选择本地文件并预审','Choose file and review')}}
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
</style>
