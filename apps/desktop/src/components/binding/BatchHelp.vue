<script setup lang="ts">
import {computed} from 'vue'
import {diagnostics,project} from '../../host'
import {t} from '../../preferences'

defineProps<{hasRows:boolean}>()
const baseline=computed(()=>diagnostics.value?.checks.layout)
</script>

<template>
  <div class="scan-note">
    <span>{{t('项目','Project')}} · <bdi>{{project?.name}}</bdi></span>
    <span>{{t('生成布局','Generated layouts')}} · {{baseline===true?t('完整','Intact'):baseline===false?t('需检查','Check required'):t('未核实','Unverified')}}</span>
    <span>{{t('Vue / Nuxt 运行效果未验证','Vue / Nuxt runtime unverified')}}</span>
  </div>
  <p class="explain">{{t('只读核对已保存的文件。勾选 1–5 页审阅差异，确认后才写入。','Checks saved files without writing. Select 1–5 pages to review. Changes require approval.')}}</p>
  <details v-if="hasRows" class="scope" data-batch-help>
    <summary>{{t('绑定会改什么？为什么有些页面需人工处理？','What changes? Why do some pages need manual review?')}}</summary>
    <div>
      <p>{{t('只为符合条件的单根元素页面引入布局，把原内容放进 content 插槽。不重排内容，不插入 CSS，不改路由，也不构建或验证运行效果。只能撤回最近一批。','For eligible single-root pages, this imports the layout and wraps the original content in its content slot. It does not reorder content, add CSS, edit routes, build or test the app. Only the latest batch can be undone.')}}</p>
      <p>{{t('多个根元素、动态指令、复杂脚本或自定义布局都可能需要人工处理。请打开页面核对具体结构，或交给开发助手审阅。','Multiple roots, dynamic directives, complex scripts or custom layouts may need manual work. Inspect the page structure or ask your agent to review it.')}}</p>
    </div>
  </details>
</template>

<style scoped>
.scan-note {display:flex;align-items:center;flex-wrap:wrap;gap:.3rem 1.25rem;font-size:.8125rem;color:var(--ui-text-secondary)}
.scan-note bdi {font-weight:600;color:var(--ui-text-primary)}
.scope {font-size:.8125rem;margin:.45rem 0}
.scope summary {color:var(--ui-brand);padding:.35rem 0;font-weight:600}
.scope p {margin:.4rem 0;color:var(--ui-text-secondary)}
</style>
