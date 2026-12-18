<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { UiButton } from '@ui-manager/components'
import { expert, t } from '../preferences'
import { project as workspace } from '../host'
import type { Draft, Review } from './model'
import type { StudioSources } from './sources'

const props=defineProps<{projectName?:string;busy:boolean;cited?:StudioSources;draft?:Draft}>()
const emit=defineEmits<{apply:[proof:Review,opener?:HTMLElement];locate:[view:string]}>()
type CheckedReview=Review & {scope?:'page'|'project';pageId?:string;blockingPending?:string[]}
const review = ref<CheckedReview>()
const dialog = ref<HTMLDialogElement>()
let reviewOpener:HTMLElement|undefined
async function show(result:Review,opener:Element|null) {
  review.value = result
  reviewOpener=opener instanceof HTMLElement ? opener : undefined
  await nextTick()
  dialog.value?.showModal()
  if(dialog.value)dialog.value.scrollTop=0
}
function close() {
  dialog.value?.close()
  review.value=undefined
  reviewOpener=undefined
}
watch(()=>props.draft,close,{deep:true})
defineExpose({show,close})
const blocked = computed(() => review.value?.blockingPending ?? review.value?.pending.filter(path => workspace.value?.bindingPending?.includes(path)) ?? [])
function changeSummary(value:unknown) {
  if (value == null) return t('未设置','Not set')
  if (typeof value !== 'object') return String(value)
  const item = value as Draft['pages'][number]
  if (!item.regions) return JSON.stringify(item)
  const rows = Object.values(item.regions).flatMap(group => group.map(row =>
    row.blocks.map(block => block.id+(block.icon?' ['+block.icon+']':'')+(block.label?' · '+block.label:'')).join(' + ')))
  return [item.title,rows.join(' → ')].filter(Boolean).join(' · ')
}
function apply() {
  if (review.value && !blocked.value.length) emit('apply',review.value,reviewOpener)
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="studio-confirm" class="studio-dialog" @cancel="close">
    <template v-if="review">
      <h2 id="studio-confirm">{{ review.kind==='undo' ? t('撤回到上一版','Restore previous revision') : t('同步布局到项目','Sync layout to project') }}</h2>
      <p>{{ projectName }} · {{ review.changes.length }} {{ t('处更改',review.changes.length===1?'change':'changes') }} · {{ review.outputs.length }} {{ t('个生成文件',review.outputs.length===1?'generated file':'generated files') }}</p>
      <p v-if="expert">{{ t('当前修订','Current revision') }} · {{ review.base.slice(0,12) }}</p>
      <p v-if="review.kind==='apply' && cited" data-review-evidence>{{ t('草稿起始依据（不会同步）','Draft sources (not synced)') }} · {{cited.pageId}} · {{cited.title}} · {{cited.rows.map(row=>row.ref.id).join(', ')}}</p>
      <p v-if="review.lockChanged">{{ t('资产锁会一并更新。','The asset lock will also change.') }}</p>
      <p v-if="review.scope==='page'" data-page-sync>{{t('只同步已绑定页面：','Sync bound page only: ')}}{{review.pageId}} · {{t('其他页面仍需分别核对。','Other views still need separate verification.')}}</p>
      <div v-if="blocked.length" role="alert" data-binding-block>
        <p>{{t('本次改动需要整项目同步。请完成剩余绑定并重新构建，再审阅差异。仅当生成文件完整、只调整一个已绑定页面且不改变插槽和共享资源时，才可能单页同步。','Project-wide changes require the remaining bindings. Rebuild and review after binding. Single-page sync requires a clean baseline and changes to just one bound layout without altering slots or shared assets.')}}</p>
        <p>{{blocked[0]}} · {{blocked.length}} {{ t('项阻断','blocking') }}</p>
        <button type="button" v-if="workspace?.pages.some(item=>item.view===blocked[0])" @click="emit('locate',blocked[0]!)">{{t('定位首个阻断页','Go to first blocked page')}}</button>
      </div>
      <ul><li v-for="entry in review.changes" :key="entry.key">
        <strong>{{ entry.key }}</strong>
        <p v-if="entry.before==null && review.pending.includes('src/views/'+entry.key+'.vue')" data-new-view>
          {{t('新页需另行创建并绑定业务视图，布局同步不会创建此文件：','Create and bind this view separately. Layout sync will not create it: ')}}
          <code>{{'src/views/'+entry.key+'.vue'}}</code>
        </p>
        <div class="review-compare">
          <p><small>{{ t('当前','Before') }}</small>{{changeSummary(entry.before)}}</p>
          <p><small>{{ t('变更后','After') }}</small>{{changeSummary(entry.after)}}</p>
        </div>
        <details v-if="typeof entry.before==='object' || typeof entry.after==='object'" :open="changeSummary(entry.before)===changeSummary(entry.after)">
          <summary>{{ t('完整差异','Full changes') }}</summary>
          <pre>{{ JSON.stringify(entry.before,null,2) || '∅' }}</pre>
          <pre>{{ JSON.stringify(entry.after,null,2) || '∅' }}</pre>
        </details>
      </li></ul>
      <details v-if="review.outputs.length>5" data-output-list>
        <summary>{{ t('生成物','Generated files') }} · {{review.outputs.length}}</summary>
        <ul><li v-for="file in review.outputs" :key="file">{{file}}</li></ul>
      </details>
      <p v-else>{{ t('生成物','Generated files') }} · {{ review.outputs.join(', ') || '—' }}</p>
      <details v-if="review.pending.length" :open="review.pending.length<=3">
        <summary>{{t('待绑定视图','Pending views')}} · {{review.pending.length}}</summary>
        <ul><li v-for="path in review.pending" :key="path">{{path}}</li></ul>
      </details>
      <div class="studio-line">
        <button autofocus type="button" :disabled="busy" @click="close">{{ t('取消','Cancel') }}</button>
        <UiButton :disabled="busy || !!blocked.length" @click="apply">{{ review.kind==='undo' ? t('确认撤回','Confirm undo') : t('确认同步','Confirm sync') }}</UiButton>
      </div>
    </template>
  </dialog>
</template>
