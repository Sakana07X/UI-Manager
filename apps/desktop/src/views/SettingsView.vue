<script setup lang="ts">
import { computed } from 'vue'
import { UiCard, UiRadioGroup, UiToggle } from '@ui-manager/components'
import SettingsLayout from '../ui-gen/settings.layout.vue'
import UpdateCenter from '../components/UpdateCenter.vue'
import ToolIcon from '../components/ToolIcon.vue'
import { lang, expert, ink, appearance, dark, t, persisted } from '../preferences'
import { native, status } from '../host'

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
</script>

<template>
  <h1 class="intro">{{ t('设置与更新','Settings & updates') }}</h1>
  <SettingsLayout :class="$style.page" :slot-class="{ appearance: $style.column, updates: $style.column }">
    <template #appearance>
      <UiCard class="settings-card general">
        <h2><ToolIcon name="adjustments" />{{ t('常规与外观','General & appearance') }}</h2>
        <div class="preferences">
          <UiRadioGroup v-model="lang" :label="t('界面语言', 'Language')" :options="languages" />
          <UiRadioGroup v-model="ink" data-workbench-ink :label="t('工作台主题','Workbench theme')" :options="inkOptions" />
          <div>
            <UiRadioGroup v-model="appearance" :label="t('外观', 'Appearance')" :options="modeOptions" />
            <p role="status" data-appearance-status>
              <ToolIcon :name="dark?'moon':'sun'" />
              {{ dark ? t('工作台当前为深色','Workbench is dark') : t('工作台当前为浅色','Workbench is light') }}{{ appearance==='system' ? t('（跟随系统）',' (system)') : '' }}{{t('。','. ')}}
              {{ t('工作台主题与明暗不改变项目配色。','Workbench appearance does not change the project theme.') }}
            </p>
          </div>
          <div class="expert">
            <UiToggle v-model="expert" :label="t('专家模式', 'Expert mode')" />
            <p>{{ t('开启后可查看技术详情，不会增加权限。','Show technical details without granting extra permissions.') }}</p>
          </div>
        </div>
        <p class="storage" role="status">{{ persisted ? t('偏好仅保存在本机，不改动项目文件。', 'Preferences stay on this device. Project files are unchanged.') :
          t('本机存储不可用，本次更改仅在当前会话有效。', 'Storage unavailable. Changes apply only to this session.') }}</p>
      </UiCard>
    </template>
    <template #updates>
      <UiCard class="settings-card">
        <h2><ToolIcon name="sync" />{{ t('版本与更新','Version & updates') }}</h2>
        <UpdateCenter :source-id="sourceId" />
      </UiCard>
    </template>
  </SettingsLayout>
</template>

<style module>
@media (640px <= width < 1024px) {
  .page .column { grid-column:span var(--phone) }
}
</style>

<style scoped>
.settings-card { min-block-size:100%; align-content:start }
h2 { display:flex; align-items:center; gap:.5rem; margin-bottom:.5rem }
.preferences { gap:clamp(1rem,2.5dvh,1.75rem) }
.preferences > * { min-inline-size:0 }
.expert { padding-top:1rem; border-top:1px solid var(--ui-border-subtle) }
p { color:var(--ui-text-secondary); font-size:var(--small) }
.storage { margin:0; padding:.875rem; background:var(--ui-bg-subtle); border-radius:var(--ui-control-radius) }
@media (min-width:1024px) {
  .settings-card { --ui-gap:clamp(1rem,2.5dvh,1.75rem) }
  .general { grid-template-rows:auto 1fr auto }
  .preferences { align-content:space-between }
}
</style>
