<script setup lang="ts">
import {UiButton} from '@ui-manager/components'
import {checkKeys} from '../../expert'
import {t} from '../../preferences'
import ToolIcon from '../ToolIcon.vue'

defineProps<{
  passed:number; completed:string; expanded:boolean
  busy:boolean; failed:boolean; disabled:boolean
}>()
const emit=defineEmits<{toggle:[];inspect:[]}>()
</script>

<template>
  <header class="bar">
    <div class="check-heading">
      <button type="button" class="expand-checks" aria-controls="project-checks" :aria-expanded="expanded" :aria-label="expanded?t('收起诊断详情','Hide check details'):t('展开诊断详情','Show check details')" @click="emit('toggle')"><ToolIcon :name="expanded?'chevron-down':'chevron-right'" /></button>
      <span class="score" :class="{pass:passed===checkKeys.length, warn:completed && passed<checkKeys.length}" :aria-label="(completed ? passed : '–')+'/'+checkKeys.length+t(' 项通过',' checks passed')" role="img">
        <strong>{{ completed ? passed : '–' }}</strong> / {{ checkKeys.length }}
      </span>
      <div>
        <h2 id="diagnostics-title">{{ t('工作区诊断','Workspace checks') }}</h2>
        <p role="status" data-testid="doctor-status">
          {{ busy ? t('正在诊断…','Checking workspace…') : failed ? t('诊断不可用，请检查本地 CLI 后重试。','Diagnostics unavailable. Check the local CLI and retry.') : completed ? t('只读检查 · ','Read-only check · ') + completed : t('尚未检查','Not checked') }}
        </p>
      </div>
    </div>
    <UiButton variant="quiet" :aria-busy="busy" :aria-disabled="busy || disabled" :disabled="disabled" @click="emit('inspect')">
      <ToolIcon name="refresh" />{{ t('重新诊断', 'Run again') }}
    </UiButton>
  </header>
</template>
