<script setup lang="ts">
import { computed } from 'vue'
import { UiButtonGroup, UiRange, UiRadioGroup } from '@ui-manager/components'
import { t } from '../../preferences'
import { bounce, type Material, type Settings, type Spec } from './settings'

const props = defineProps<{ kind:Spec['kind']; motion:Settings; material?:Material }>()
const initial = props.motion.easing
const options = computed(() => {
  const choices = [
    {value:'ease-out',label:t('自然减速','Ease out')}, {value:bounce,label:t('弹性回弹','Bounce')},
    {value:'linear',label:t('线性','Linear')}, {value:'none',label:t('瞬时','Instant')},
  ]
  if (!choices.some(item => item.value===initial)) choices.unshift({value:initial,label:t('原曲线','Original')})
  return choices
})
</script>

<template>
  <div class="controls">
    <template v-if="material && 'blur' in material">
      <UiRange v-model="material.blur" :max="32" data-blur :label="t('模糊半径','Blur')+' (px)'" />
      <UiRange v-model="material.radius" :max="32" data-radius :label="t('圆角','Radius')+' (px)'" />
      <UiRange v-model="material.opacity" :min="20" data-opacity :label="t('透明度','Opacity')+' (%)'" />
      <UiRange v-model="material.highlight" data-highlight :label="t('边框高光','Highlight')+' (%)'" />
    </template>
    <template v-else-if="material">
      <UiRange v-model="material.radius" :max="32" data-radius :label="t('圆角','Radius')+' (px)'" />
      <UiRange v-model="material.border" :max="8" data-border :label="t('边框粗细','Border')+' (px)'" />
      <UiRange v-model="material.shadow" :max="20" data-shadow :label="t('投影强度','Shadow')+' (px)'" />
      <span>{{ t('留白密度','Density') }}</span>
      <UiButtonGroup v-model="material.density" data-density :label="t('留白密度','Density')" :options="[
        {value:'compact',label:t('紧凑','Compact')},{value:'balanced',label:t('均衡','Balanced')},
        {value:'airy',label:t('宽松','Airy')}]" />
    </template>
    <template v-else>
      <UiButtonGroup v-if="kind==='motion'" v-model="motion.kind" :label="t('演示对象','Object')" data-mode
        :options="[{value:'press',label:t('按压','Press')},{value:'card',label:t('卡片','Card')},
          {value:'drawer',label:t('抽屉','Drawer')},{value:'switch',label:t('开关','Switch')}]" />
      <UiRange v-model="motion.duration" :min="40" :max="600" data-duration :label="t('时长','Duration')+' (ms)'" />
      <UiRadioGroup v-model="motion.easing" data-easing :options="options" :label="t('缓动曲线','Easing')" />
      <UiRange v-model="motion.amount" :min="1" :max="40" data-amount :label="t('幅度','Amplitude')+' (px)'" />
    </template>
  </div>
</template>

<style scoped>
.controls { display:grid; grid-template-columns:minmax(0,1fr); gap:.75rem }
</style>
