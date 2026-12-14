<!-- ui-manager sha256:6e46d5cd99c016f0051d8c5cb60673ffaab8d494b25267eea021a8231516b419 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="order-detail">
    <div class="ui-row">
      <div class="ui-block" data-slot="summary" style="--desk:8;--tablet:12;--phone:12" :class="slotClass?.['summary']"><slot name="summary" /></div>
      <div class="ui-block" data-slot="timeline" style="--desk:4;--tablet:12;--phone:12" :class="slotClass?.['timeline']"><slot name="timeline" /></div>
    </div>
  </div>
</template>
