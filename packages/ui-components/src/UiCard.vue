<script setup lang="ts">
defineProps<{ title?: string }>()
defineSlots<{ header?(): unknown; default?(): unknown; footer?(): unknown }>()
</script>

<template>
  <section class="uic uic-card">
    <header v-if="title || $slots.header"><slot name="header"><h2>{{ title }}</h2></slot></header>
    <slot />
    <footer v-if="$slots.footer"><slot name="footer" /></footer>
  </section>
</template>
