<!-- ui-manager sha256:32dbec315c834e11b8f5a36793539528a73ae796574429adc78688d9156c625c -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="library">
    <div class="ui-row">
      <div class="ui-block" data-slot="knowledge-library" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['knowledge-library']"><slot name="knowledge-library" /></div>
    </div>
  </div>
</template>
