<!-- ui-manager sha256:83e68bc9c92d4b29f0121a22e765e6303b07d8c8406c286dc15659c987b897ea -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="sources" data-layout-mode="workbench">
    <div class="ui-row">
      <div class="ui-block" data-slot="private-intake" style="--desk:6;--tablet:12;--phone:12" :class="slotClass?.['private-intake']"><slot name="private-intake" /></div>
      <div class="ui-block" data-slot="official-sources" style="--desk:6;--tablet:12;--phone:12" :class="slotClass?.['official-sources']"><slot name="official-sources" /></div>
    </div>
  </div>
</template>
