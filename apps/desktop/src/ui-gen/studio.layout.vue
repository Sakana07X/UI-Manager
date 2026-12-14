<!-- ui-manager sha256:3e475b59743cc79e0c539fa9a9f4f93cc2f8f6e47355ae3c02ff521c13a5cdae -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="studio">
    <div class="ui-row ui-row--tracks" style="--ui-cols:13.5rem minmax(0,1fr) 15.5rem">
      <div class="ui-block" data-slot="tree" style="--desk:3;--tablet:6;--phone:12" :class="slotClass?.['tree']"><slot name="tree" /></div>
      <div class="ui-block" data-slot="stage" style="--desk:6;--tablet:6;--phone:12" :class="slotClass?.['stage']"><slot name="stage" /></div>
      <div class="ui-block" data-slot="properties" style="--desk:3;--tablet:12;--phone:12" :class="slotClass?.['properties']"><slot name="properties" /></div>
    </div>
  </div>
</template>
