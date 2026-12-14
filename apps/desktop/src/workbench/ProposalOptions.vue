<script setup lang="ts">
import { UiButton } from '@ui-manager/components'
import { t } from '../preferences'
import { byId } from '../components/references'
import type { Proposal } from './proposal'

defineProps<{alternatives:Proposal[];busy:boolean}>()
const emit=defineEmits<{choose:[option:Proposal]}>()
</script>

<template>
  <div class="proposal-choices">
    <article v-for="option in alternatives" :key="option.scenarioId" :data-design-option="option.scenarioId">
      <h3>{{option.scenario}}</h3>
      <p>{{option.layout}}</p>
      <div v-if="byId.get(option.scenarioId)?.palette" class="preview-colors" :aria-label="option.color" role="img">
        <span v-for="(hex,tone) in byId.get(option.scenarioId)?.palette?.values" :key="option.scenarioId+':'+tone" :style="{backgroundColor:hex}" />
      </div>
      <p>{{option.style}}</p>
      <p><strong>{{t('取舍','Trade-offs')}}</strong> · {{option.tradeoffs.join(' · ')}}</p>
      <p v-if="option.conflicts.length">{{option.conflicts.join(' · ')}}</p>
      <details>
        <summary>{{t('适用条件与出处','Fit and sources')}} · {{option.upstreamEvidence.length}}</summary>
        <p>{{option.applicability}}</p>
        <p>{{option.constraints.join(' · ')}}</p>
        <p>{{option.risks.join(' · ')}}</p>
        <div v-for="e in option.upstreamEvidence" :key="e.id">
          <strong>{{e.title}}</strong> · {{e.source}} · {{e.license}}
          <code>{{e.sourceKey}}</code>
          <code>{{e.url}}</code>
        </div>
      </details>
      <div class="pick">
        <small>{{option.impact}}</small>
        <UiButton :data-design-choose="option.scenarioId" :disabled="busy" @click="emit('choose',option)">{{t('选择并查看方案','Choose and inspect')}}</UiButton>
      </div>
    </article>
  </div>
</template>

<style scoped>
.proposal-choices { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr)); gap:.8rem }
.proposal-choices article { display:flex; flex-direction:column; gap:.55rem; border:1px solid var(--rule); background:var(--ui-bg-canvas); padding:.85rem; border-radius:.65rem; min-inline-size:0 }
.proposal-choices h3,.proposal-choices p { margin:0 }
.proposal-choices p { color:var(--ui-text-primary) }
.proposal-choices .pick { display:grid; gap:.45rem; margin-block-start:auto }
.preview-colors { display:flex; border-radius:.35rem; overflow:hidden; border:1px solid var(--rule) }
.preview-colors span { flex:1; block-size:1.6rem }
.proposal-choices code { display:block; font-size:.75rem; line-height:1.5 }
</style>
