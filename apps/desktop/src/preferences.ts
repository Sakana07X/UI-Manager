import { computed, ref, watch } from 'vue'

import { native } from './host'

export type Language = 'zh' | 'en'
type Ink = 'february-ink' | 'swiss-ink'
type Appearance = 'light' | 'dark' | 'system'
const storageKey = 'ui-manager:workbench:v1'
function read(): Record<string, unknown> {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || '{}')
    return data && typeof data === 'object' ? data : {}
  } catch { return {} }
}
const initial = read()
function savedAppearance(): Appearance {
  const current = initial.appearance
  if (current === 'light' || current === 'dark' || current === 'system') return current
  // Keep explicit preferences from hosts that used the older theme/boolean forms.
  if (initial.theme === 'light' || initial.theme === 'dark' || initial.theme === 'system') return initial.theme
  if (typeof initial.dark === 'boolean') return initial.dark ? 'dark' : 'light'
  return 'system'
}
export const lang = ref<Language>(initial.lang === 'en' ? 'en' : 'zh')
watch(lang, locale => {
  void native?.invoke('desktop_set_locale', { locale }).catch(() => {})
}, { immediate: true, flush: 'sync' })
export const expert = ref(initial.expert === true)
export const collapsed = ref(initial.collapsed === true)
// Workbench chrome only; no project palette is selected or loaded here.
export const ink = ref<Ink>(initial.ink === 'swiss-ink' ? 'swiss-ink' : 'february-ink')
let storedInk = typeof initial.ink === 'string' ? initial.ink : ink.value
export const appearance = ref<Appearance>(savedAppearance())
export const persisted = ref(true)
const system = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(system.matches)
system.addEventListener('change', e => { systemDark.value = e.matches })
export const dark = computed(() => appearance.value === 'system' ? systemDark.value : appearance.value === 'dark')
export function t(zh: string, en: string) { return lang.value === 'zh' ? zh : en }
export function toggleTheme() { appearance.value = dark.value ? 'light' : 'dark' }

watch([lang, ink, dark, appearance], () => {
  const root = document.documentElement
  root.lang = lang.value === 'zh' ? 'zh-CN' : 'en'
  root.dataset.theme = dark.value ? 'dark' : 'light'
  root.dataset.ink = ink.value
  root.dataset.appearance = appearance.value
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content',root.dataset.theme)
}, { immediate: true, flush: 'sync' })

// Only local display preferences, never workspace paths, tokens or project settings.
watch([lang, expert, collapsed, appearance, ink], (current, previous) => {
  if (current[4] !== previous[4]) storedInk = ink.value
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      lang: lang.value, expert: expert.value, collapsed: collapsed.value,
      ink:storedInk, appearance: appearance.value
    }))
    persisted.value = true
  } catch { persisted.value = false }
}, {flush:'sync'})
