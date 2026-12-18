<!-- ui-manager sha256:1fe86395ac0c8c15beee93250a5a678ee2411d5da6cf655eb6907d1bf4e1b225 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="review" data-layout-mode="workbench">
    <div class="ui-row ui-row--tracks" style="--ui-cols:13.5rem minmax(0,1fr) 18rem">
      <div class="ui-block" data-slot="tree" style="--desk:3;--tablet:12;--phone:12" :class="slotClass?.['tree']"><slot name="tree" /></div>
      <div class="ui-block" data-slot="stage" style="--desk:6;--tablet:12;--phone:12" :class="slotClass?.['stage']"><slot name="stage" /></div>
      <div class="ui-block" data-slot="properties" style="--desk:3;--tablet:12;--phone:12" :class="slotClass?.['properties']"><slot name="properties" /></div>
    </div>
  </div>
</template>
