<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Tone } from './types'
const props = withDefaults(defineProps<{ tone?: Tone; title?: string; dismissible?: boolean; closeLabel?: string }>(), { tone: 'info', closeLabel: '关闭提示' })
defineSlots<{ default?(): unknown }>()
const emit = defineEmits<{ dismiss: [] }>()
const dismissed = ref<string>()
const identity = computed(() => JSON.stringify([props.title, props.tone]))
</script>

<template>
  <div v-show="dismissed !== identity" class="uic uic-alert" :data-tone="tone" :role="tone === 'danger' ? 'alert' : 'status'">
    <div><strong v-if="title">{{ title }}</strong><slot /></div>
    <button v-if="dismissible" type="button" :aria-label="closeLabel" @click="dismissed = identity; emit('dismiss')">×</button>
  </div>
</template>
