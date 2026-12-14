<script setup lang="ts">
import {computed} from 'vue'
import {UiButton} from '@ui-manager/components'
import {t} from '../../preferences'
import type {Review} from '../bindingBatch'

const {review,recovering,writingBlocked}=defineProps<{review:Review;recovering:boolean;writingBlocked:boolean}>()
const emit=defineEmits<{back:[];apply:[]}>()
const noticeForApproval=computed(()=>{
  if(review.recovery && review.files.every(file=>!file.edits.length))
    return t('系统确认后仅清除中断记录，不改源码。','System approval clears the interrupted record only. No source changes.')
  if(review.kind==='undo')return review.recovery
    ? t('系统确认后恢复差异所示的源码，成功后删除临时副本。','System approval restores the source changes shown. Temporary copies are removed on success.')
    : t('系统确认后还原所示源码。成功后删除临时副本和这批撤回记录。','System approval reverts the source shown. Success clears temporary copies and this undo record.')
  return t('系统确认后才改源码。成功后删除临时副本，仅最近一批可撤回。','Source edits require system approval. Success clears temporary copies. Only the last batch can be undone.')
})
</script>

<template>
  <div class="batch-foot approval">
    <p id="binding-approval" data-batch-safety>{{noticeForApproval}}</p>
    <UiButton variant="secondary" data-batch-back :aria-label="t('返回，不写入','Back without writing')" @click="emit('back')">{{t('返回','Back')}}</UiButton>
    <UiButton data-batch-apply aria-describedby="binding-approval" :disabled="writingBlocked" @click="emit('apply')">{{recovering?t('确认恢复','Confirm recovery'):review.kind==='undo'?t('确认撤回','Confirm undo'):t('确认绑定','Confirm binding')}} · {{review.files.length}}</UiButton>
  </div>
</template>

<style scoped>
.approval {display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto auto;gap:.45rem .75rem}
.approval p {margin:0;color:var(--ui-text-primary);font-size:.8125rem;line-height:1.45}
@media (max-width:48rem){
  .approval {grid-template-columns:minmax(0,auto) minmax(0,auto);gap:.5rem;justify-content:stretch}
  .approval p {grid-column:1/-1;max-inline-size:none}
}
</style>
