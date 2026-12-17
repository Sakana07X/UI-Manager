<script setup lang="ts">
import { computed, ref, type VNode } from 'vue'
import { UiAlert, UiBadge, UiButton, UiCard } from '@ui-manager/components'
import { native, readStatus, status, statusBusy, statusUnavailable } from '../host'
import { t } from '../preferences'
import ToolIcon from './ToolIcon.vue'

defineProps<{ sourceId:string }>()
type Inspection = {
  version:string; channel:'stable'|'beta'; artifactCount:number; filesComplete:boolean
  signatureStatus:'no-trust-root'|'verified'|'invalid'
}
const info = computed(() => status.value?.updateInfo)
const release = computed(() => info.value?.offlineRelease)
const configured = computed(() => info.value?.mode === 'configured')
const result = ref<Inspection>()
const state = ref<'idle'|'busy'|'cancelled'|'error'>('idle')
const refreshed = ref(false)
const busy = computed(() => state.value === 'busy' || statusBusy.value)
const unavailable = computed(() => t('不可用','Unavailable'))
const feed = computed(() => {
  if (status.value?.updates==='verified') return t('签名已验证','Signature verified')
  if (configured.value) return t('已配置签名发布源','Signed feed configured')
  if (native && !info.value) return unavailable.value
  return t('仅离线','Offline only')
})
const signature = computed(() => {
  switch (result.value?.signatureStatus) {
    case 'verified': return t('签名已验证','Signature verified')
    case 'invalid': return t('签名无效','Invalid signature')
    default: return t('缺少离线信任根，无法验证签名。','No offline trust root. Signature unverified.')
  }
})
function availability(value?:boolean) {
  if (value === undefined) return '—'
  return value ? t('可用','Available') : t('无','None')
}
function revealWarning({ el }:VNode) {
  if (el instanceof HTMLElement) el.scrollIntoView({block:'center',behavior:'instant'})
}
async function refresh() {
  if (busy.value) return
  state.value = 'idle'
  refreshed.value = false
  refreshed.value = await readStatus() === true && !release.value?.unavailable
}
async function inspect() {
  if (!native || busy.value) return
  result.value = undefined
  refreshed.value = false
  state.value = 'busy'
  try {
    const data = await native.invoke('desktop_update_inspect_offline') as Inspection | {cancelled:true}
    if ('cancelled' in data) {
      state.value = 'cancelled'
      return
    }
    if (!data.filesComplete) throw Error()
    result.value = data
    state.value = 'idle'
  } catch {
    state.value = 'error'
  }
}
</script>

<template>
  <section class="updates" data-update-center :aria-label="t('更新与版本','Updates & version')">
    <div class="bar version">
      <div>
        <small>{{ t('桌面版本','Desktop version') }}</small>
        <strong>{{ native ? status?.appVersion ?? unavailable : t('本地网页预览','Local web preview') }}</strong>
      </div>
      <div v-if="sourceId">
        <small>{{ t('源码标识 · 用于核对发布说明','Source ID · Compare with release notes') }}</small>
        <code data-source-id>{{ sourceId }}</code>
      </div>
    </div>
    <section class="feed">
      <div class="bar">
        <h3>{{ t('签名发布源','Release feed') }}</h3>
        <UiBadge v-if="info?.pubkeyInvalid" tone="danger">{{ t('校验配置异常','Invalid verification config') }}</UiBadge>
        <UiBadge v-else-if="status?.updates==='invalid'" tone="danger">{{ t('签名无效','Invalid signature') }}</UiBadge>
        <UiBadge v-else :tone="configured || status?.updates==='verified' ? 'success' : 'neutral'">{{ feed }}</UiBadge>
      </div>
      <UiAlert v-if="info?.pubkeyInvalid" tone="danger" @vue:mounted="revealWarning">
        {{ t('更新校验配置异常，文件可能已被篡改，请勿安装更新。','Update verification config is invalid and may have been tampered with. Do not install updates.') }}
      </UiAlert>
      <UiAlert v-else-if="status?.updates==='invalid'" tone="danger" @vue:mounted="revealWarning">
        {{ t('发布源签名校验失败，请勿安装更新。','Feed signature verification failed. Do not install updates.') }}
      </UiAlert>
      <p>{{ t('刷新仅读取本机状态，不联网、不下载。','Refresh reads local status only. No network access or downloads.') }}</p>
      <p v-if="info">{{ info.requireSignedVersion
        ? t('版本号必须与签名中的版本一致。','The version must match the signed version.')
        : t('未强制验证签名中的版本号。','Signed version matching is optional.') }}</p>
    </section>
    <section class="releases">
      <h3>{{ t('本机离线版本','Local releases') }}</h3>
      <p v-if="release?.unavailable" role="status">{{ t('无法读取本机更新目录状态，请检查目录和版本清单。','Local release status unavailable. Check the update folder and manifest.') }}</p>
      <dl v-else>
        <div><dt>{{ t('已激活','Active') }}</dt><dd>{{ release ? release.current ?? t('未激活','Inactive') : '—' }}</dd></div>
        <div><dt>{{ t('回滚','Rollback') }}</dt><dd>{{ release?.rollbackAvailable && release.previous ? release.previous : availability(release?.rollbackAvailable) }}</dd></div>
        <div><dt>{{ t('CLI 备份','CLI backup') }}</dt><dd>{{ availability(release?.cliBackupAvailable) }}</dd></div>
      </dl>
      <details v-if="!release?.unavailable && release?.staged.length">
        <summary>{{ t('已暂存版本','Staged versions') }} ({{ release.staged.length }})</summary>
        <p>{{ release.staged.join(' · ') }}</p>
      </details>
    </section>
    <section class="inspection">
      <h3>{{ t('离线包预检','Offline inspection') }}</h3>
      <p>{{ t('选择解压后的文件夹，核对清单、文件和签名。核验不会安装更新。','Select an extracted folder to check its manifest, files and signature. This does not install the update.') }}</p>
      <div class="actions">
        <UiButton variant="secondary" :disabled="!native" :aria-disabled="busy || !native" @click="refresh"><ToolIcon name="refresh" />{{ t('刷新状态','Refresh status') }}</UiButton>
        <UiButton :disabled="!native" :aria-disabled="busy || !native" @click="inspect">{{ t('选择离线更新包核验（只读）','Inspect offline bundle (read-only)') }}</UiButton>
      </div>
    </section>
    <div role="status" aria-atomic="true">
      <p v-if="!native">{{ t('请在桌面端刷新状态或选择文件夹核验。网页预览不访问本机文件。','Use the desktop app to refresh status or inspect a folder. Web preview cannot read local files.') }}</p>
      <p v-else-if="state==='busy'">{{ t('正在选择或核验离线包…','Selecting or inspecting a bundle…') }}</p>
      <p v-else-if="state==='cancelled'">{{ t('已取消选择。','Selection cancelled.') }}</p>
      <p v-else-if="state==='error'">{{ t('无法核验，请检查清单、签名和声明文件是否完整。','Inspection failed. Check the manifest, signature and declared files.') }}</p>
      <p v-if="statusUnavailable">{{ t('无法读取桌面状态。','Desktop status unavailable.') }}</p>
      <p v-else-if="statusBusy">{{ t('正在刷新本机状态…','Refreshing local status…') }}</p>
      <p v-else-if="refreshed">{{ t('已刷新本机状态。','Local status refreshed.') }}</p>
    </div>
    <UiCard v-if="result" data-update-result :role="result.signatureStatus==='invalid' ? undefined : 'status'">
      <div class="bar">
        <h3>{{ t('离线包核验','Bundle inspection') }}</h3>
        <UiBadge :tone="result.signatureStatus==='verified' ? 'success' : result.signatureStatus==='invalid' ? 'danger' : 'warning'">{{ signature }}</UiBadge>
      </div>
      <UiAlert v-if="result.signatureStatus==='invalid'" tone="danger" @vue:mounted="revealWarning">
        {{ t('签名校验失败，文件可能已被篡改，请勿安装。','Signature verification failed. Files may have been tampered with. Do not install.') }}
      </UiAlert>
      <p>{{ result.version }} · {{ result.channel==='stable' ? t('稳定版','Stable') : t('测试版','Beta') }}</p>
      <p>{{ t('制品数量','Artifacts') }} {{ result.artifactCount }} · {{ t('声明文件完整','Declared files complete') }}</p>
    </UiCard>
  </section>
</template>

<style scoped>
.updates { display:grid; gap:var(--ui-gap); grid-template-columns:minmax(0,1fr) }
.version { padding:1rem; border-radius:var(--ui-control-radius); background:var(--ui-bg-subtle) }
.feed,.releases,.inspection { display:grid; gap:.5rem }
.releases,.inspection { padding-block-start:var(--ui-gap); border-block-start:1px solid var(--ui-border-subtle) }
.actions { margin-top:.5rem }
h3 { font-size:var(--ui-body) }
strong { font-size:var(--ui-heading) }
.updates > [role=status]:empty { display:none }
code, strong { display:block; user-select:text; font-weight:600 }
dl { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.5rem }
summary { color:var(--ui-brand); font-weight:600 }
p { margin:0; color:var(--ui-text-secondary) }
</style>
