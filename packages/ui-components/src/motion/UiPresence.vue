<script setup lang="ts">
import { retire, type MotionLevel } from './motion'
defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{
  show: boolean
  level?: MotionLevel
  trigger?: HTMLElement | null
}>(), { level: 'subtle' })
</script>

<template>
  <Transition name="uim-presence" @before-leave="element => retire(element, trigger)">
    <div v-if="show" v-bind="$attrs" class="uim-presence" :data-motion="level">
      <slot />
    </div>
  </Transition>
</template>
