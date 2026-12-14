<script setup lang="ts">
import { UiIcon as SpriteIcon } from '@ui-manager/components'
import sprite from '../assets/tool-icons.svg?no-inline'
import library from '../assets/tool-icons.json'

// Desktop-only presentation icons use their own pinned, licensed symbol sheet.
// Project preview icons continue to use the project's independently compiled sprite.
withDefaults(defineProps<{
  name: keyof typeof library.glyphs
  size?: string | number
}>(), { size: '1.125rem' })
</script>

<template>
  <SpriteIcon class="tool-icon" :name="library.glyphs[name]" :sprite="sprite" :size="size" />
</template>

<style scoped>
.tool-icon { flex: none; color: inherit; vertical-align: middle }
</style>
