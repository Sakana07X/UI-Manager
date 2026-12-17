<!-- ui-manager sha256:0412c08c8471024f4ea9b221c55749fe24af48c2288f80edbed741f85d1d7f44 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="agent">
    <div class="ui-row">
      <div class="ui-block" data-slot="agent-guide" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['agent-guide']"><slot name="agent-guide" /></div>
    </div>
  </div>
</template>
