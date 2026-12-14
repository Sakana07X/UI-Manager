<script setup lang="ts">
import sprite from '../ui-gen/icons-sprite.svg?no-inline'
import type {IconName} from '../ui-gen/icons'
defineProps<{name: IconName}>()
</script>

<template>
  <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 24 24">
    <use :href="sprite + '#' + name"/>
  </svg>
</template>
