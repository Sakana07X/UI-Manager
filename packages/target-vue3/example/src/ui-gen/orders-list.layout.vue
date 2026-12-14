<!-- ui-manager sha256:7c7570a30131d84785ee3e428551f70d90584ded3ff2a4dbadbc49b6ab332715 -->
<script setup lang="ts">
defineProps<{slotClass?: Record<string,string>}>()
</script>
<template>
  <div class="ui-page" data-page="orders-list">
    <div class="ui-row">
      <div class="ui-block" data-slot="toolbar" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['toolbar']"><slot name="toolbar" /></div>
    </div>
    <div class="ui-row">
      <div class="ui-block" data-slot="orders-count" style="--desk:4;--tablet:6;--phone:12" :class="slotClass?.['orders-count']"><slot name="orders-count" /></div>
      <div class="ui-block" data-slot="revenue" style="--desk:4;--tablet:6;--phone:12" :class="slotClass?.['revenue']"><slot name="revenue" /></div>
      <div class="ui-block" data-slot="pending" style="--desk:4;--tablet:12;--phone:12" :class="slotClass?.['pending']"><slot name="pending" /></div>
    </div>
    <div class="ui-row">
      <div class="ui-block" data-slot="order-table" style="--desk:12;--tablet:12;--phone:12" :class="slotClass?.['order-table']"><slot name="order-table" /></div>
    </div>
    <div data-overlay="create-order" data-mobile="bottom-sheet"><slot name="create-order" /></div>
  </div>
</template>
