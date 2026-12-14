<!-- ui-manager sha256:2b32b5d325388ce64c1a0293f28e9e8347e88c1ae0c881eeac92426be52d4548 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="connect">
    <div class="ui-row">
      <div class="ui-block" data-slot="diagnostics" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['diagnostics']"><slot name="diagnostics" /></div>
    </div>
    <div class="ui-row">
      <div class="ui-block" data-slot="clients" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['clients']"><slot name="clients" /></div>
    </div>
    <div class="ui-row">
      <div class="ui-block" data-slot="activity" style="--desk:8;--tablet:12;--phone:12" :class="slotClass?.['activity']"><slot name="activity" /></div>
      <div class="ui-block" data-slot="usage" style="--desk:4;--tablet:12;--phone:12" :class="slotClass?.['usage']"><slot name="usage" /></div>
    </div>
  </div>
</template>
