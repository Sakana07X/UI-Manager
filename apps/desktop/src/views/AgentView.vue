<script setup lang="ts">
import { nextTick } from 'vue'
import { useRouter } from 'vue-router'
import AgentLayout from '../ui-gen/agent.layout.vue'
import McpHelp from '../components/McpHelp.vue'
import Diagnostics from '../components/Diagnostics.vue'
import { pageId, project, recoveryNeeded } from '../host'
import { t } from '../preferences'

const router = useRouter()
async function close() {
  await router.push('/connect')
  await nextTick()
  document.querySelector<HTMLElement>('[data-connect-agent]')?.focus()
}
</script>

<template>
  <AgentLayout>
    <template #agent-guide>
      <McpHelp @close="close">
        <label class="agent-page">{{ t('核对页面','Page to check') }}
          <select v-model="pageId" data-agent-page>
            <option v-for="page in project?.pages" :key="page.id" :value="page.id">{{ page.title }} · {{ page.route }}</option>
          </select>
        </label>
      </McpHelp>
      <template v-if="project?.ready && !project.readOnly && !recoveryNeeded">
        <Diagnostics />
      </template>
      <RouterLink v-else to="/connect">{{ t('前往项目工作区','Go to workspace') }}</RouterLink>
    </template>
  </AgentLayout>
</template>

<style scoped>
.agent-page { display:flex; align-items:center; gap:.75rem; margin-block-end:var(--ui-gap) }
.agent-page select { flex:1; min-inline-size:0; max-inline-size:30rem; color:var(--ui-text-primary); padding:.5rem; background:var(--paper); border:1px solid var(--rule); border-radius:var(--ui-control-radius) }
</style>
