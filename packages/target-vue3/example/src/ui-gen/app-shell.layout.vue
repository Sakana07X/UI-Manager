<!-- ui-manager sha256:933f37ab06743dab10cf8875902163c917ef9a87f44ee740a67dc6616bba1484 -->
<script lang="ts">
import type {MotionPreset} from './motion'
const pages: [string,string,string][] = [["orders-list","","default"],["order-detail","orders-list","default"]]
const rules: [string,string,MotionPreset][] = [["orders-list","order-detail","none"]]
export function routeMotion(from: string, to: string) {
  const previous = pages.find(p => p[0] === from)
  const next = pages.find(p => p[0] === to)
  const backward = !!to && previous?.[1] === to
  const override = rules.find(r => r[0] === from && r[1] === to)
  let preset: MotionPreset = "none"
  if (override) preset = override[2]
  else if (previous && next && previous[2] !== next[2]) preset = "none"
  else if (backward || (from && next?.[1] === from)) preset = "none"
  return {preset, direction: backward ? 'backward' : 'forward'} as const
}
export default {name:'AppShellLayout'}
</script>
<template>
  <div class="ui-shell" data-shell="admin-dashboard">
    <nav aria-label="主导航">
      <RouterLink to="/orders">订单</RouterLink>
    </nav>
    <slot name="command-search" />
    <slot name="theme-toggle" />
    <slot name="toast-host" />
    <slot name="confirm-host" />
    <main><slot /></main>
  </div>
</template>
