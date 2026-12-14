<script setup lang="ts">
import type {MotionPreset} from '../ui-gen/motion'
defineProps<{preset:MotionPreset; direction:'forward'|'backward'}>()
</script>

<template>
  <div :data-dir="direction">
    <Transition :name="preset" mode="out-in"><slot /></Transition>
  </div>
</template>
