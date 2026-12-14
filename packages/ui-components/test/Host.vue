<script setup lang="ts">
import { h, onMounted, reactive, ref, type Component } from 'vue'
import { UiButton, UiIcon, UiInput, UiToolbar } from '@ui-manager/components'
import { createComponentMap } from '@ui-manager/components/catalog'
import '@ui-manager/components/style.css'
import '../../target-vue3/example/src/ui-gen/tokens.css'

import { cases, type Trigger } from './cases'

const controls = createComponentMap()
const entries = cases.map(item => ({ ...item, state: reactive({ ...item.props }) }))
onMounted(() => {
  const roots = document.querySelectorAll('main > section > .host > .uic')
  if (roots.length !== 26 || Object.keys(controls).length !== 26) {
    throw new Error('Expected 26 mounted controls, received ' + roots.length)
  }
  for (const entry of entries) {
    const host = document.querySelector('#' + entry.id + ' > .host')
    if (!host || host.children.length !== 1 || !host.querySelector(entry.selector)) {
      throw new Error('Missing control or semantic element: ' + entry.id)
    }
  }
})
const clicks = ref(0)
const query = ref('draft')
const decisions = ref('')
function demo(item: typeof entries[number], props: Trigger['props']) {
  for (const key of Object.keys(item.state)) delete item.state[key]
  Object.assign(item.state, item.props, props)
}
const Override = () => h('button', { onClick: () => clicks.value++ }, 'Local action')
const Meter = () => h('meter', { value: 3, max: 5 })
const extended = createComponentMap({ 'ui-button': Override, 'local-meter': Meter })
if (controls['ui-button'] === extended['ui-button'] || 'local-meter' in controls || !Object.isFrozen(extended)) {
  throw new Error('Component catalogs must be independent')
}
let rejected = false
try { createComponentMap({ 'local-invalid': './local.vue' as unknown as Component }) } catch { rejected = true }
if (!rejected) throw new Error('Module paths must not be accepted as components')
</script>

<template>
  <main>
    <output id="clicks">{{ clicks }}</output>
    <output id="decisions">{{ decisions }}</output>
    <component :is="extended['ui-button']" />
    <component :is="extended['local-meter']" />
    <svg hidden><symbol id="local:check" viewBox="0 0 24 24"><path d="M2 12L9 19L22 6" /></symbol></svg>
    <UiIcon name="local:check" sprite="" label="Complete" />
    <UiIcon name="local:check" sprite="" />
    <section v-for="entry in entries" :key="entry.id" :id="entry.id">
      <button v-for="trigger in entry.changes" :key="trigger.id" type="button"
        :data-trigger="trigger.id" @click="demo(entry, trigger.props)">{{ trigger.id }}</button>
      <button type="button" data-trigger="reset" @click="demo(entry, {})">Reset</button>
      <div class="host">
        <component :is="controls[entry.id]" v-bind="entry.state"
          @update:model-value="entry.state.modelValue = $event" @update:open="entry.state.open = $event"
          @update:items="entry.state.items = $event" @cancel="decisions = 'cancel'" @confirm="decisions = 'confirm'"
          @click="entry.id === 'ui-button' && clicks++">
          <template v-if="entry.id === 'ui-toolbar'" #default>
            <UiButton>Save changes</UiButton>
            <UiInput v-model="query" label="Filter" />
            <UiButton disabled>Discard changes</UiButton>
            <a href="#ui-disclosure">See details</a>
          </template>
          <template v-else-if="entry.id === 'ui-disclosure'" #default>
            {{ entry.text }}
            <UiToolbar label="Details actions">
              <UiButton v-show="false">Hidden action</UiButton>
              <UiButton>Copy details</UiButton>
            </UiToolbar>
          </template>
          <template v-else-if="entry.text" #default>{{ entry.text }}</template>
          <template v-if="entry.id === 'ui-split-pane'" #start>Pages</template>
          <template v-if="entry.id === 'ui-split-pane'" #end>Layout preview</template>
        </component>
      </div>
    </section>
  </main>
</template>
<style>
body { margin: 0; background: var(--ui-bg-canvas); color: var(--ui-text-primary) }
main { width: min(100% - 2rem, 50rem); margin: 1rem auto }
section { margin-block-end: 1rem }
.host { margin-block: .5rem; min-width: 0 }
</style>
