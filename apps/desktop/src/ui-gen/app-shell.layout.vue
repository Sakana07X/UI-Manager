<!-- ui-manager sha256:d00edda0c5875fddae6038783f0752f818c7cd2deacfbd2b7bf17f1f6b9ad962 -->
<script lang="ts">
import type {MotionPreset} from './motion'
const pages: [string,string,string][] = [["connect","","default"],["studio","","default"],["library","","default"],["review","","default"]]
const rules: [string,string,MotionPreset][] = []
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
  <div class="ui-shell" data-shell="app-workspace">
    <slot name="topbar" />
    <slot name="navigation">
    <nav aria-label="主导航">
      <RouterLink to="/connect">项目工作区</RouterLink>
      <RouterLink to="/studio">页面工作台</RouterLink>
      <RouterLink to="/library">设计库</RouterLink>
    </nav>
    </slot>
    <main><slot name="current-view" /></main>
    <slot name="settings" />
  </div>
</template>
