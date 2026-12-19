<script setup lang="ts">
import { TabsRoot, TabsList, TabsTrigger, TabsContent } from 'reka-ui'

const props = defineProps<{ english?: boolean }>()
const t = (zh:string, en:string) => props.english ? en : zh
const views = [
  [t('概览','Overview'), t('本周完成了 8 个页面。','8 pages completed this week.')],
  [t('活动','Activity'), t('刚刚更新了首页。','Home was just updated.')],
  [t('成员','Team'), t('3 位编辑者，2 位访客。','3 editors and 2 guests.')],
] as const
</script>

<template>
  <TabsRoot class="tabs" :default-value="views[0][0]">
    <TabsList class="bar" :aria-label="t('项目动态','Project updates')">
      <TabsTrigger v-for="[name] in views" :key="name" class="tab" :value="name">{{ name }}</TabsTrigger>
    </TabsList>
    <TabsContent v-for="[name,description] in views" :key="name" class="content" :value="name">
      {{ description }}
    </TabsContent>
  </TabsRoot>
</template>

<style scoped>
.tabs { width:min(100%,24rem); background:var(--ui-bg-surface,Canvas); border:1px solid var(--ui-border-subtle,ButtonBorder); border-radius:.8rem }
.bar { display:flex; padding:.4rem; border-bottom:1px solid var(--ui-border-subtle,ButtonBorder) }
.tab { flex:1; padding:.6rem .2rem; border:0; border-radius:.45rem; background:transparent; color:inherit; font:inherit; cursor:pointer }
.tab[data-state=active] { background:var(--ui-brand-subtle,ButtonFace); color:var(--ui-brand,LinkText); font-weight:650 }
.content { padding:1.5rem 1rem }
</style>
