<script setup lang="ts">
import { computed } from 'vue'
const props = withDefaults(defineProps<{
  pages: number; label?: string; firstLabel?: string; previousLabel?: string; nextLabel?: string; lastLabel?: string
}>(), { label: '分页', firstLabel: '首页', previousLabel: '上一页', nextLabel: '下一页', lastLabel: '末页' })
const value = defineModel<number>({ required: true })
const total = computed(() => Math.max(1, Math.floor(props.pages)))
const page = computed(() => Math.min(total.value, Math.max(1, Math.floor(value.value))))
</script>

<template>
  <nav class="uic uic-pages" :aria-label="label">
    <button type="button" :aria-label="firstLabel" :disabled="page === 1" @click="value = 1">«</button>
    <button type="button" :aria-label="previousLabel" :disabled="page === 1" @click="value = page - 1">‹</button>
    <output>{{ page }} / {{ total }}</output>
    <button type="button" :aria-label="nextLabel" :disabled="page === total" @click="value = page + 1">›</button>
    <button type="button" :aria-label="lastLabel" :disabled="page === total" @click="value = total">»</button>
  </nav>
</template>
