<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import PrivateAssets from './PrivateAssets.vue'
import UpdateCenter from './UpdateCenter.vue'
import { UiButton, UiDialog, UiRadioGroup, UiToggle } from '@ui-manager/components'
import { lang, expert, ink, appearance, dark, t, persisted } from '../preferences'
import { native, status, statusBusy, statusUnavailable, readStatus } from '../host'

const SourceCatalog = defineAsyncComponent(() => import('./SourceCatalog.vue'))
const open = defineModel<boolean>('open', { required: true })
const panel=ref<'display'|'private'|'sources'|'updates'>('display')
defineExpose({ openPrivate(){ panel.value='private'; open.value=true } })
watch(open,active=>{if(!active)panel.value='display'})
const sourceId = computed(() => {
  const id=status.value?.sourceId
  return native && typeof id==='string' && /^[0-9A-F]{12}$/.test(id) ? id : ''
})
const inkOptions = computed(() => [
  { value:'february-ink', label:t('二月墨蓝', 'February Ink') },
  { value:'swiss-ink', label:t('瑞士黑白', 'Swiss Ink') },
])
const modeOptions = computed(() => [
  { value: 'system', label: t('跟随系统', 'System') },
  { value: 'light', label: t('浅色', 'Light') },
  { value: 'dark', label: t('深色', 'Dark') },
])
const languages = [{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }]
const updates = computed(() => {
  if (!native) return t('浏览器预览不安装桌面更新。', 'Desktop updates are unavailable in browser preview.')
  if (statusUnavailable.value) return t('无法读取桌面更新状态。', 'Unable to read update status.')
  switch (status.value?.updates) {
    case 'invalid': return t('签名校验失败，已阻止更新。', 'Signature check failed. Update blocked.')
    case 'verified': return t('签名校验通过。', 'Signature verified.')
    case 'unconfigured': return status.value.updateInfo?.mode === 'configured'
      ? t('已配置签名发布源。','Signed feed configured.')
      : t('尚未配置签名更新源。', 'No signed update source configured.')
    default: return t('尚未确认。', 'Not checked yet.')
  }
})
</script>

<template>
  <UiDialog v-model:open="open" :title="t('设置与更新', 'Settings & updates')" :close-label="t('关闭', 'Close')">
    <div class="settings-tabs" role="group" :aria-label="t('设置分区','Settings section')">
      <button type="button" :aria-pressed="panel==='display'" @click="panel='display'">{{t('外观与主题','Appearance & theme')}}</button>
      <button type="button" data-private-open :aria-pressed="panel==='private'" @click="panel='private'">{{t('私有库与收录','Private imports')}}</button>
      <button type="button" data-sources-open :aria-pressed="panel==='sources'" @click="panel='sources'">{{t('来源与许可','Sources & licenses')}}</button>
      <button type="button" data-updates-open :aria-pressed="panel==='updates'" @click="panel='updates'">{{t('更新','Updates')}}</button>
    </div>
    <PrivateAssets v-if="open && panel==='private'" />
    <SourceCatalog v-else-if="open && panel==='sources'" />
    <UpdateCenter v-else-if="open && panel==='updates'" :source-id="sourceId" />
    <div v-else class="preferences">
      <UiRadioGroup v-model="lang" :label="t('界面语言', 'Language')" :options="languages" />
      <UiRadioGroup v-model="ink" data-workbench-ink :label="t('工作台主题','Workbench theme')" :options="inkOptions" />
      <UiRadioGroup v-model="appearance" :label="t('外观', 'Appearance')" :options="modeOptions" />
      <p role="status" data-appearance-status>
        {{ dark ? t('工作台当前为深色','Workbench is dark') : t('工作台当前为浅色','Workbench is light') }}{{ appearance==='system' ? t('（跟随系统）',' (system)') : '' }}{{t('。','. ')}}
        {{ t('工作台主题与明暗不改变项目配色。','Workbench appearance does not change the project theme.') }}
      </p>
      <UiToggle v-model="expert" :label="t('专家模式', 'Expert mode')" />
      <p>{{ t('默认模式只显示常用信息。开启专家模式可查看技术详情，不会增加权限。','Standard mode shows the essentials. Expert mode adds technical details without granting extra permissions.') }}</p>
      <p>{{ persisted ? t('偏好仅保存在本机，不改动项目文件。', 'Preferences stay on this device. Project files are unchanged.') :
        t('本机存储不可用，本次更改仅在当前会话有效。', 'Storage unavailable. Changes apply only to this session.') }}</p>
      <hr>
      <h3>{{ t('版本与更新', 'Version & updates') }}</h3>
      <p>{{ native ? (status?.appVersion ?? t('版本未知', 'Version unknown')) : t('本地网页预览', 'Local web preview') }}</p>
      <p v-if="sourceId" class="source-id">
        {{ t('源码标识', 'Source ID') }} <code data-source-id>{{ sourceId }}</code>
        <small>{{ t('可与发布说明核对，不代表安装包已签名。','Compare with the release notes. This is not a signature.') }}</small>
      </p>
      <p role="status">{{ updates }}</p>
      <UiButton v-if="native" variant="secondary" :loading="statusBusy" @click="readStatus">
        {{ t('刷新状态', 'Refresh status') }}
      </UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.source-id code { user-select:text; font-weight:600; color:var(--ui-text-primary); overflow-wrap:anywhere }
.source-id small { display:block; margin-block-start:.25rem }
.settings-tabs { display:flex; flex-wrap:wrap; gap:.25rem; margin-block-end:1rem; padding-block-end:.625rem; border-block-end:1px solid var(--ui-border-subtle) }
.settings-tabs button { padding:.45rem .55rem; background:transparent; color:var(--ui-text-secondary); border:0; border-radius:.375rem; font-size:.8125rem }
.settings-tabs button[aria-pressed=true] { background:var(--ui-brand); color:var(--ui-text-inverse); font-weight:600 }
.settings-tabs button:is(:hover,:focus-visible):not([aria-pressed=true]) { background:var(--ui-bg-subtle) }
</style>
