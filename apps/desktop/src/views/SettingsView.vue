<script setup lang="ts">
import { computed } from 'vue'
import { UiCard, UiRadioGroup, UiToggle } from '@ui-manager/components'
import SettingsLayout from '../ui-gen/settings.layout.vue'
import UpdateCenter from '../components/UpdateCenter.vue'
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
  <SettingsLayout>
    <template #appearance>
      <UiCard class="preferences">
        <h2>{{ t('常规与外观','General & appearance') }}</h2>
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
      </UiCard>
    </template>
    <template #updates>
      <UiCard>
        <h2>{{ t('版本与更新','Version & updates') }}</h2>
        <UpdateCenter :source-id="sourceId" />
      </UiCard>
    </template>
  </SettingsLayout>
</template>
