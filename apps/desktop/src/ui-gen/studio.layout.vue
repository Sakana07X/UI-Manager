<!-- ui-manager sha256:9c15f4f8f0e04faaf4bd06fc5f987c36e26d3da8ca4903e0f45dca1586b1356f -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="studio" data-layout-mode="workbench">
    <div class="ui-row ui-row--tracks" style="--ui-cols:13.5rem minmax(0,1fr) 18rem">
      <div class="ui-block" data-slot="tree" style="--desk:3;--tablet:12;--phone:12" :class="slotClass?.['tree']"><slot name="tree" /></div>
      <div class="ui-block" data-slot="stage" style="--desk:6;--tablet:12;--phone:12" :class="slotClass?.['stage']"><slot name="stage" /></div>
      <div class="ui-block" data-slot="properties" style="--desk:3;--tablet:12;--phone:12" :class="slotClass?.['properties']"><slot name="properties" /></div>
    </div>
  </div>
</template>
