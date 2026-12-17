<!-- ui-manager sha256:828d1645c865f42ffa24b448f6e30ab597c3638b9401621d60ff264c638560eb -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="settings">
    <div class="ui-row">
      <div class="ui-block" data-slot="appearance" style="--desk:6;--tablet:6;--phone:12" :class="slotClass?.['appearance']"><slot name="appearance" /></div>
      <div class="ui-block" data-slot="updates" style="--desk:6;--tablet:6;--phone:12" :class="slotClass?.['updates']"><slot name="updates" /></div>
    </div>
  </div>
</template>
