<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {UiBadge,UiButton} from '@ui-manager/components'
import {writing} from '../../host'
import {t} from '../../preferences'
import type {Batch} from '../../assetBridge'

const props=defineProps<{batch:Batch;author:string;license:string;pending:boolean;allowed:boolean}>()
const approved=defineModel<boolean>('approved',{required:true})
const emit=defineEmits<{finish:[commit:boolean]}>()
const title=ref<HTMLElement>()
const ready=computed(()=>props.batch.items.filter(row=>row.status==='ready').length)
const labels=computed(()=>({
  ready:t('可收录','Ready'),duplicate:t('已存在','Duplicate'),conflict:t('同名冲突','Conflict'),
  'material-only':t('仅资料','Material only'),skipped:t('已跳过','Skipped'),
}))
onMounted(()=>{
  title.value?.focus()
  title.value?.scrollIntoView({block:'start'})
})
</script>

<template>
  <section data-intake-batch>
    <h3 ref="title" tabindex="-1">{{t('批量预审','Batch review')}} · {{ready}} / {{batch.items.length}} {{t('可收录','ready')}}</h3>
    <p>{{author}} · {{license}} · {{batch.scope==='project'?t('当前项目','Project'):t('全局私有库','Personal library')}}</p>
    <p>{{t('仅显示文件名。取消后不会收录本批素材。','Only file names are shown. Cancelling discards the entire batch.')}}</p>
    <p v-if="batch.truncated">{{t('已达扫描上限，仅处理清单中的文件。','Scan limit reached. Only listed files are included.')}}</p>
    <ol v-if="batch.items.length" tabindex="0" :aria-label="t('预审清单','Review files')">
      <li v-for="row in batch.items" :key="row.name" :data-batch-status="row.status">
        <div><strong>{{row.fileName}}</strong><UiBadge :tone="row.status==='ready'?'success':row.status==='conflict'?'warning':'neutral'">{{labels[row.status]}}</UiBadge></div>
        <span>{{row.id}} · {{row.kind}}</span>
        <code>SHA-256 · {{row.digest || '—'}}</code>
      </li>
    </ol>
    <p v-else>{{t('没有可预审的文件。','No eligible files found.')}}</p>
    <p v-if="ready<batch.items.length">{{t('其余项目不会写入。资料可单独导入并转换。','Other items will be discarded. Import material individually for conversion.')}}</p>
    <label v-if="ready">
      <input type="checkbox" data-batch-approved v-model="approved" :disabled="pending">
      {{t('已核对所有可收录项的署名、权限和写入范围','I verified attribution, rights and destination for all ready files')}}
    </label>
    <div class="actions">
      <UiButton variant="secondary" data-batch-cancel :disabled="pending || writing" @click="emit('finish',false)">{{t('取消全部暂存','Cancel batch')}}</UiButton>
      <UiButton v-if="ready" data-batch-commit :disabled="!allowed || !approved || pending" @click="emit('finish',true)">{{t('确认收录','Import')}} · {{ready}}</UiButton>
    </div>
  </section>
</template>

<style scoped>
section { display:grid; gap:.65rem; min-inline-size:0 }
p,span,code { margin:0; color:var(--ui-text-secondary) }
ol { margin:0; padding:0 .45rem 0 0; max-block-size:clamp(10rem,38dvh,24rem); overflow:auto }
li { display:grid; gap:.25rem; padding:.65rem; border-radius:var(--ui-control-radius); background:var(--ui-bg-subtle) }
li+li { margin-block-start:.5rem }
li div,label { display:flex; align-items:center; gap:.5rem }
li div { justify-content:space-between; flex-wrap:wrap }
input { flex:none; inline-size:1rem; block-size:1rem; margin:0; accent-color:var(--ui-brand) }
code { font:.75rem/1.45 var(--ui-mono) }
</style>
