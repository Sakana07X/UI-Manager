<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { UiBadge, UiButton, UiDrawer, UiToast } from '@ui-manager/components'
import ToolIcon from '../../components/ToolIcon.vue'
import { injectPlayground } from '../playground/usePlayground'
import { lang, t } from '../../preferences'
import { designGoals, dirty, pageId, project, requestedScenario } from '../../host'
import type { KitTarget } from './types'
import { appendGoal, groups, privateLabel, privateWarning, useCopy, type useDesignKit } from './useDesignKit'

const kit = inject<ReturnType<typeof useDesignKit>>('design-kit-api')!
const playground = injectPlayground()
const { items, count, notice, change } = kit
const toasts = ref<{id:string;message:string}[]>([])
const host = ref<HTMLElement>(document.body)
let serial = 0
function syncHost() {
  host.value = document.querySelector<HTMLElement>('dialog:modal') ?? document.body
}
watch(notice, (current, _, cleanup) => {
  if (!current) return
  const timer = setTimeout(() => { notice.value = undefined },5000)
  cleanup(() => clearTimeout(timer))
}, { immediate:true })
watch([items,notice], ([next], [prev], cleanup) => {
  syncHost()
  toasts.value = []
  if (next===prev || notice.value || !change.value) return
  const message = change.value==='added'
    ? t('已加入项目灵感清单（当前 '+count.value+' 项）','Added to inspiration kit ('+count.value+')')
    : t('已从项目灵感清单移除','Removed from inspiration kit')
  toasts.value = [{id:String(++serial),message}]
  const timer = setTimeout(() => { toasts.value = [] },2500)
  cleanup(() => clearTimeout(timer))
})
const target = ref<KitTarget>('vue3')
const open = ref(false)
watch([open,playground.spec], ([tray,spec], _, cleanup) => {
  toasts.value = []
  if (!tray && !spec) {
    host.value = document.body
    return
  }
  syncHost()
  // The lazy playground may mount after this render.
  const observer = new MutationObserver(syncHost)
  observer.observe(document.body,{ subtree:true, attributes:true, attributeFilter:['open'] })
  cleanup(() => observer.disconnect())
}, { flush:'post', immediate:true })
const router = useRouter()
const canApply = computed(() => count.value && project.value?.ready && !project.value.readOnly && !dirty.value)
function apply() {
  if (!canApply.value || !pageId.value) return
  const id = pageId.value
  designGoals.value[id] = appendGoal(designGoals.value[id] ?? '', kit.studioGoalSummary(lang.value))
  requestedScenario.value = kit.studioTarget() ?? { id:'' }
  open.value = false
  void router.push('/studio')
}
const manual = ref<HTMLElement>()
const { copy, copied, fallback, reset } = useCopy()
watch([items, lang, open, target], reset, { flush:'sync' })
watch(fallback, () => manual.value?.focus(), { flush:'post' })
</script>

<template>
  <UiButton data-kit-trigger variant="secondary" aria-haspopup="dialog"
    :aria-expanded="open" @click="open=true">
    <ToolIcon name="palette" /> {{ t('项目灵感清单','Inspiration kit') }}
    <UiBadge :tone="count?'brand':'neutral'">{{ count }}</UiBadge>
  </UiButton>
  <Teleport :to="host">
    <UiToast data-kit-toast v-model:items="toasts" :label="t('清单提示','Kit updates')" :dismiss-prefix="t('关闭','Dismiss ')" />
    <div v-if="notice" :key="notice.id" role="status" class="notice">
      <span v-if="notice.reason==='full'">{{ t('已选满 24 项，请先移除一项。','Kit full (24). Remove an item first.') }}</span>
      <span v-else-if="notice.reason==='storage'">{{ t('无法保存到本机，请及时复制。','Storage unavailable. Copy your kit before leaving.') }}</span>
      <span v-else>{{ t('该条目信息有误，无法加入。','This item could not be validated.') }}</span>
      <UiButton variant="quiet" @click="notice=undefined">{{ t('知道了','Dismiss') }}</UiButton>
    </div>
  </Teleport>
  <UiDrawer v-model:open="open" data-kit-drawer :title="t('项目灵感清单','Inspiration kit')+' · '+count+'/24'" :close-label="t('关闭','Close')">
    <p v-if="!count">{{ t('从设计库加入灵感，组合后可复制交接说明。','Add references or visual samples to build a brief.') }}</p>
    <section v-for="group in groups(items)" :key="group.kind">
      <h3>{{ group.label[lang] }}</h3>
      <p v-if="group.kind==='private'">{{privateWarning[lang]}}</p>
      <div v-for="item in group.entries" :key="item.id" class="row">
        <div>{{ item.title[lang] }}
          <template v-if="item.kind==='private'">
            <div><UiBadge>{{privateLabel(item,lang)}}</UiBadge></div>
            <small>{{item.sourceName}} · {{item.license}}</small>
          </template>
          <div v-else><UiBadge>{{ item.sourceName }}</UiBadge></div>
        </div>
        <UiButton variant="quiet" :data-kit-remove="item.id" :aria-label="t('移除 ','Remove ')+item.title[lang]"
          @click="kit.remove(item.id)">{{ t('移除','Remove') }}</UiButton>
      </div>
    </section>
    <label v-if="count">{{ t('交接目标','Implementation target') }}
      <select v-model="target" data-kit-target>
        <option value="vue3">{{ t('Vue 3（完整编译）','Vue 3 (Full compiler)') }}</option>
        <option value="html">{{ t('HTML（静态令牌与页面）','HTML (Tokens & static pages)') }}</option>
        <option value="web-generic">{{ t('跨框架令牌（Web 通用）','Framework-agnostic tokens (Web)') }}</option>
      </select>
    </label>
    <div role="status">
      <p v-if="copied==='exec'">{{ t('已复制可执行交接包','Implementation brief copied') }}</p>
      <p v-else-if="copied">{{ t('已复制交接说明','Brief copied') }}</p>
      <template v-if="fallback">
        <p>{{ t('剪贴板不可用，请选中下方内容复制。','Clipboard unavailable. Select the brief below and copy it.') }}</p>
        <pre ref="manual" tabindex="0">{{ fallback==='exec' ? kit.exportExecutableBrief(lang,target) : kit.exportBrief(lang) }}</pre>
      </template>
    </div>
    <template v-if="count" #footer>
      <UiButton variant="quiet" data-kit-clear @click="kit.clear">{{ t('清空','Clear') }}</UiButton>
      <UiButton variant="secondary" data-kit-copy @click="copy(kit.exportBrief(lang),'brief')">{{ t('复制交接说明','Copy brief') }}</UiButton>
      <UiButton :variant="canApply?'secondary':'primary'" data-kit-copy-exec @click="copy(kit.exportExecutableBrief(lang,target),'exec')">
        {{ t('复制可执行交接包','Copy implementation brief') }}
      </UiButton>
      <UiButton v-if="canApply" data-kit-to-studio @click="apply">{{ t('带入页面工作台','Apply in workbench') }}</UiButton>
    </template>
  </UiDrawer>
</template>

<style scoped>
select { display:block; width:100%; margin-block:.5rem; border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius);
  background:var(--paper); color:var(--ui-text-primary); padding:.6rem; font:inherit }
section { margin-block:1rem }
h3 { color:var(--ui-brand); font-size:.9rem }
.row,.notice { display:flex; align-items:center; justify-content:space-between; gap:.5rem; padding-block:.7rem; border-bottom:1px solid var(--rule) }
.row>div { min-width:0; display:grid; gap:.3rem; overflow-wrap:anywhere }
.notice { position:fixed; bottom:1rem; inset-inline:1rem; margin:auto; width:fit-content; z-index:10;
  background:var(--ui-bg-elevated); border:1px solid var(--ui-border-default); border-radius:var(--ui-control-radius); padding:.5rem .8rem }
dialog > .notice { position:sticky; inset-inline:auto; bottom:0; max-width:100% }
pre { padding:.7rem; white-space:pre-wrap; overflow-wrap:anywhere; font-size:.82rem; background:var(--wash); user-select:all }
</style>
