<!-- ui-manager sha256:1f1b0e80ca37964ebc0684a9c3791c206987df3123650ef5637077dc1a719b7c -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="studio">
    <div class="ui-row">
      <div class="ui-block" data-slot="tree" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['tree']"><slot name="tree" /></div>
    </div>
    <div class="ui-row">
      <div class="ui-block" data-slot="stage" style="--desk:8;--tablet:12;--phone:12" :class="slotClass?.['stage']"><slot name="stage" /></div>
      <div class="ui-block" data-slot="properties" style="--desk:4;--tablet:12;--phone:12" :class="slotClass?.['properties']"><slot name="properties" /></div>
    </div>
  </div>
</template>
