<script setup lang="ts">
import { retire, type MotionLevel, type MotionPreset, type SwitchStrategy } from './motion'
withDefaults(defineProps<{
  stateKey: string | number
  strategy?: SwitchStrategy
  direction?: 'forward' | 'backward'
  preset?: MotionPreset
  level?: MotionLevel
  trigger?: HTMLElement | null
}>(), { strategy: 'sequential', direction: 'forward', level: 'subtle' })
</script>

<template>
  <div class="uim-switch" :data-strategy="strategy" :data-dir="direction" :data-motion="level"
    :data-preset="preset ?? (strategy === 'spatial' ? 'slide-x' : 'cross-fade')">
    <Transition name="uim-swap" :mode="strategy === 'sequential' ? 'out-in' : undefined"
      @before-leave="element => retire(element, trigger)">
      <div :key="stateKey" class="uim-switch-panel"><slot /></div>
    </Transition>
  </div>
</template>
