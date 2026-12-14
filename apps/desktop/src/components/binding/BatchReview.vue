<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../../preferences'
import type {Review} from '../bindingBatch'

const {review,recovering,undoAvailable}=defineProps<{review:Review;recovering:boolean;undoAvailable:boolean}>()
const targetLabel=computed(()=>review.kind==='bind'?t('绑定后','After binding')
  :recovering?t('恢复后','After recovery'):t('撤回后','After undo'))
</script>

<template>
  <section :data-batch-review="recovering?'recover':review.kind">
    <p class="explain">{{t('未写入。仅列出将改动的业务源码行，包含换行和缩进。请逐项核对。','Not written yet. Only changed lines of source are shown, including line breaks and indentation. Review each file.')}}</p>
    <p v-if="review.kind==='bind' && undoAvailable" class="issue">{{t('确认并写入成功后，新的绑定记录将替换上一批撤回记录。','A successful write replaces undo history for the previous batch.')}}</p>
    <details v-for="file in review.files" :key="file.pageId" open :data-batch-file="file.pageId">
      <summary><bdi>{{file.view}}</bdi> · {{file.edits.length}} {{t('处变更',file.edits.length===1?'change':'changes')}}</summary>
      <p v-if="!file.edits.length" class="explain">{{t('文件未发生变化。确认后仅清除中断记录。','File unchanged. Approval clears the interrupted record only.')}}</p>
      <div v-for="change in file.edits" :key="change.line+':'+change.column" class="change">
        <small>{{t('第 ','Line ')}}{{change.line}}{{t(' 行，第 ', ', column ')}}{{change.column}}{{t(' 列','')}}</small>
        <div class="before"><b>{{t('修改前','Before')}}</b><pre role="group" :aria-label="file.view+' · '+t('第 ','Line ')+change.line+t(' 行 · 修改前',' · Before')" tabindex="0" v-text="change.before"></pre></div>
        <div class="after"><b>{{targetLabel}}</b><pre role="group" :aria-label="file.view+' · '+t('第 ','Line ')+change.line+t(' 行 · ',' · ')+targetLabel" tabindex="0" v-text="change.after"></pre></div>
      </div>
    </details>
    <p v-if="review.kind==='bind'" class="explain">{{t('写入时在本机临时备份所选源码。成功后仅保留最近一批的插入记录与文件摘要供撤回，不自动构建或提交。','Local source copies are temporary. Only the most recent batch’s insertions and file hashes are kept for undo. No automatic build or commit.')}}</p>
  </section>
</template>

<style scoped>
details {border-block-start:1px solid var(--rule);margin:.45rem 0}
summary {font-family:var(--ui-mono);padding:.625rem .125rem;margin-block-end:.5rem;border-radius:var(--ui-control-radius)}
.change {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.375rem;margin-block-end:.85rem}
.change small {grid-column:1/-1;color:var(--ui-text-secondary)}
.change div {padding:.55rem .75rem;border-radius:.5rem;font-size:.8125rem}
.change .before {background:var(--ui-bg-subtle);color:var(--ui-text-secondary)}
.change .after {background:var(--ui-success-subtle);color:var(--ui-success);border-inline-start:3px solid currentColor;padding-inline-start:calc(.75rem - 3px)}
.change pre {padding:0;margin:.25rem 0 0;max-block-size:min(16rem,32dvh);overflow:auto;color:var(--ui-text-primary);background:transparent;overflow-wrap:anywhere;font:.8125rem/1.55 var(--ui-mono);white-space:pre-wrap;tab-size:2}
.change pre:empty::before {content:"∅"}
[data-batch-review=undo] .after {background:var(--ui-info-subtle);color:var(--ui-info)}
[data-batch-review=recover] .after {background:var(--ui-warning-subtle);color:var(--ui-warning)}
@media (max-width:42rem){
  .change {grid-template-columns:minmax(0,1fr)}
}
@media (forced-colors:active){
  .change div {border:1px solid ButtonText}
  .change .after {border-inline-start:3px solid ButtonText}
}
</style>
