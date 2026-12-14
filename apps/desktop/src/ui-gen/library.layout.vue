<!-- ui-manager sha256:b710b9244cb1b73e59c6c406c4dd9c4721f07528dab888cdd7aecbaad07c0873 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="library">
    <div class="ui-row">
      <div class="ui-block" data-slot="library-header" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['library-header']"><slot name="library-header" /></div>
    </div>
    <div class="ui-row">
      <div class="ui-block" data-slot="knowledge-library" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['knowledge-library']"><slot name="knowledge-library" /></div>
    </div>
  </div>
</template>
