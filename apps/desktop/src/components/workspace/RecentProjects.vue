<script setup lang="ts">
import { ref } from 'vue'
import { choosing, dirty, native, status, writing } from '../../host'
import { t } from '../../preferences'
import ToolIcon from '../ToolIcon.vue'

defineEmits<{open:[key:string]}>()
const pending=ref(false)
const failed=ref(false)
async function forget(key:string) {
  if (!native || pending.value || !status.value) return
  pending.value=true
  failed.value=false
  const previous=status.value
  try {
    await native.invoke('project_forget',{key})
    if(status.value===previous)status.value={...previous,recentProjects:previous.recentProjects?.filter(item=>item.key!==key)}
  } catch {failed.value=true}
  finally {pending.value=false}
}
</script>

<template>
  <section v-if="status?.recentProjects?.length" class="recent">
    <strong>{{t('最近项目','Recent projects')}}</strong>
    <div v-for="item in status.recentProjects" :key="item.key">
      <button type="button" data-reopen :disabled="choosing || writing || dirty || pending" @click="$emit('open',item.key)">
        <ToolIcon name="folder" /><bdi>{{item.name}}</bdi>
      </button>
      <button type="button" data-forget :disabled="choosing || pending" :aria-label="t('从最近项目移除 ','Remove from recents ')+item.name" @click="forget(item.key)">
        {{t('移除','Remove')}}
      </button>
    </div>
    <small v-if="failed" role="alert">{{t('无法更新最近项目。','Could not update recent projects.')}}</small>
  </section>
</template>

<style scoped>
.recent {max-inline-size:24rem;margin:1rem auto;text-align:start;font-size:.875rem}
.recent > div {display:flex;justify-content:space-between;gap:.25rem;margin-block-start:.25rem}
.recent button {display:flex;align-items:center;gap:.5rem;min-block-size:2.75rem;border:0;border-radius:var(--ui-control-radius);padding:.5rem;background:transparent;color:var(--ui-brand);font:inherit;cursor:pointer}
.recent button:hover {background:var(--accent-wash)}
.recent [data-reopen] {flex:1;min-inline-size:0;text-align:start;overflow-wrap:anywhere}
.recent [data-forget] {color:var(--ui-text-secondary);font-size:.8125rem}
</style>
