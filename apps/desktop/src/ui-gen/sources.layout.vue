<!-- ui-manager sha256:5a5a746046e3f152b8c9a847f313ee826a8591f373d4f2f52b15bb1bb0dec884 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="sources" data-layout-mode="workbench">
    <div class="ui-row">
      <div class="ui-block" data-slot="private-intake" style="--desk:6;--tablet:6;--phone:12" :class="slotClass?.['private-intake']"><slot name="private-intake" /></div>
      <div class="ui-block" data-slot="official-sources" style="--desk:6;--tablet:6;--phone:12" :class="slotClass?.['official-sources']"><slot name="official-sources" /></div>
    </div>
  </div>
</template>
