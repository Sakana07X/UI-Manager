<!-- ui-manager sha256:9201e639f046bf2769edebbd65e7fd4553613a3c9240de1fb403bfd55eaf87ab -->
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
      <div class="ui-block" data-slot="activity" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['activity']"><slot name="activity" /></div>
    </div>
  </div>
</template>
