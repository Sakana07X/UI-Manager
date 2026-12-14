<script setup lang="ts">
import {ref} from 'vue'
import {useRouter} from 'vue-router'
import AppShell, {routeMotion} from './ui-gen/app-shell.layout.vue'
import UiSwitch from './components/UiSwitch.vue'

const night = ref(false)
const motion = ref(routeMotion('',''))
useRouter().afterEach((to,from,failure) => {
  if (!failure) motion.value = routeMotion(String(from.name ?? ''),String(to.name ?? ''))
})
function toggle() {
  night.value = !night.value
  document.documentElement.dataset.theme = night.value ? 'dark' : 'light'
}
</script>

<template>
  <AppShell>
    <template #theme-toggle>
      <button class="theme" type="button" @click="toggle">{{ night ? '浅色模式' : '深色模式' }}</button>
    </template>
    <RouterView v-slot="{Component, route}">
      <UiSwitch :preset="motion.preset" :direction="motion.direction">
        <component :is="Component" :key="route.fullPath"/>
      </UiSwitch>
    </RouterView>
  </AppShell>
</template>
