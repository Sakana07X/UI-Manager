<!-- ui-manager sha256:af248a15e3a93fd1b408288f723170ef8a894fcb70b82db1ef76ce8b3372ece4 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="settings">
    <div class="ui-row">
      <div class="ui-block" data-slot="appearance" style="--desk:6;--tablet:12;--phone:12" :class="slotClass?.['appearance']"><slot name="appearance" /></div>
      <div class="ui-block" data-slot="updates" style="--desk:6;--tablet:12;--phone:12" :class="slotClass?.['updates']"><slot name="updates" /></div>
    </div>
  </div>
</template>
