<!-- ui-manager sha256:753167e2ece8f63bfdb09668ec86fbfd9ec2441d74e966a8e717635b67dfa965 -->
<script lang="ts">
import type {MotionPreset} from './motion'
const pages: [string,string,string][] = [["connect","","default"],["studio","","default"],["agent","","default"],["library","","default"],["sources","","default"],["settings","","default"],["review","","default"]]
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
      <div class="ui-nav-group" data-nav-group="工作流">
        <span class="ui-nav-group-label">工作流</span>
        <RouterLink to="/connect">项目工作区</RouterLink>
        <RouterLink to="/studio">页面工作台</RouterLink>
        <RouterLink to="/agent">连接 Agent</RouterLink>
      </div>
      <div class="ui-nav-group" data-nav-group="资产库">
        <span class="ui-nav-group-label">资产库</span>
        <RouterLink to="/library">设计库</RouterLink>
        <RouterLink to="/sources">私有库与来源</RouterLink>
      </div>
      <div class="ui-nav-group" data-nav-group="系统">
        <span class="ui-nav-group-label">系统</span>
        <RouterLink to="/settings">设置与更新</RouterLink>
      </div>
    </nav>
    </slot>
    <main><slot name="current-view" /></main>
    <slot name="settings" />
  </div>
</template>
