<!-- ui-manager sha256:1fc7df4813f515b17089f96c9cb9ec056b603a38e0bb2fde4cedb21db289862d -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="review">
    <div class="ui-row">
      <div class="ui-block" data-slot="preview-host" style="--desk:8;--tablet:12;--phone:12" :class="slotClass?.['preview-host']"><slot name="preview-host" /></div>
      <div class="ui-block" data-slot="review-panel" style="--desk:4;--tablet:12;--phone:12" :class="slotClass?.['review-panel']"><slot name="review-panel" /></div>
    </div>
  </div>
</template>
