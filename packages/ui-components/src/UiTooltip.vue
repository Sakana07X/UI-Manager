<script setup lang="ts">
import { ref, useId } from 'vue'
defineProps<{ label: string; text: string }>()
defineSlots<{ default?(): unknown }>()
const uid = useId()
const hovered = ref(false)
const focus = ref(false)
const dismissed = ref(false)
</script>

<template>
  <span class="uic uic-tip" @pointerenter="hovered = $event.pointerType !== 'touch'; dismissed = false" @pointerleave="hovered = false"
    @keydown.esc.stop="dismissed = true">
    <button type="button" :aria-label="label" :aria-describedby="uid" @focus="focus = true; dismissed = false"
      @blur="focus = false" @click="focus = true; dismissed = false"><slot>{{ label }}</slot></button>
    <span :id="uid" role="tooltip" v-show="!dismissed && (focus || hovered)">{{ text }}</span>
  </span>
</template>
