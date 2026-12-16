import { computed, onScopeDispose, ref, watch } from 'vue'
import { project } from '../../host'
import { sources, type catalog } from '../../components/references'
import type { DesignKitApi, KitItem, KitItemKind } from './types'

type Entry = typeof catalog.entries[number]

export function useCopy() {
  let copyToken = 0
  const copied = ref('')
  const fallback = ref('')
  function reset() {
    copyToken++
    copied.value = fallback.value = ''
  }
  onScopeDispose(reset)
  async function copy(text: string, id: string) {
    reset()
    const token = copyToken
    try {
      await navigator.clipboard.writeText(text)
      if (token === copyToken) copied.value = id
    } catch {
      if (token === copyToken) fallback.value = id
    }
  }
  return { copy, copied, fallback, reset }
}

const labels = {
  style: { zh:'风格与配色', en:'Styles & palettes' },
  layout: { zh:'页面结构', en:'Layouts' },
  component: { zh:'组件', en:'Components' },
  motion: { zh:'动效', en:'Motion' },
  icon: { zh:'图标', en:'Icons' },
  reference: { zh:'参考', en:'References' },
} satisfies Record<KitItemKind, KitItem['title']>

export function groups(items: KitItem[]) {
  return (Object.keys(labels) as KitItemKind[]).map(kind => ({
    kind, label:labels[kind], entries:items.filter(item => item.kind === kind),
  })).filter(group => group.entries.length)
}

function classify(entry: Entry): KitItemKind {
  if (entry.palette || entry.kind === 'material' || entry.kind === 'style') return 'style'
  if (entry.kind === 'layout' || entry.kind === 'motion' || entry.kind === 'icon') return entry.kind
  return 'reference'
}

export function selection(entry: Entry, snippet?: string): KitItem {
  const source = sources.get(entry.sourceId)!
  return {
    id:entry.id, title:entry.title, kind:classify(entry), summary:entry.recommendation,
    sourceId:source.id, sourceName:source.name, license:source.license,
    url:entry.palette?.url ?? entry.url, snippet,
  }
}

function plain(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || /\\|~~~|\0|\bfile:\//i.test(value)) return false
  const text = value
    .replace(/https?:\/\/[^\s<>"'，。；、！？：,;()[\]{}]+/gi, url => URL.canParse(url) ? ' ' : url)
    .replace(/<\/[a-z][\w:.-]*\s*>|\/>|\/\*|\*\//gi, ' ')
  return !/(?:^|[^\p{L}\p{N}_])(?:(?:~|\.\.?)\/|\/(?!\s))/u.test(text)
}

function localized(value: unknown) {
  return !!value && typeof value === 'object' && 'zh' in value && 'en' in value &&
    plain(value.zh) && plain(value.en)
}

function valid(value: unknown): value is KitItem {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  return plain(item.id) && plain(item.sourceId) && plain(item.sourceName) &&
    plain(item.kind) && Object.hasOwn(labels,item.kind) && localized(item.title) &&
    (item.summary === undefined || localized(item.summary)) &&
    (item.license === undefined || plain(item.license)) &&
    (item.snippet === undefined || plain(item.snippet)) &&
    (item.url === undefined || (plain(item.url) && /^https?:\/\/[^\s<>\\]+$/i.test(item.url) && URL.canParse(item.url)))
}

function restore(key: string): KitItem[] {
  const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
  if (!Array.isArray(data) || data.length > 24 || !data.every(valid)) return []
  return new Set(data.map(item => item.id)).size === data.length ? data : []
}

function itemLines(item: KitItem, language: 'zh' | 'en') {
  const zh = language === 'zh'
  return ['', '### '+item.title[language], '',
    ...(item.summary ? [item.summary[language], ''] : []),
    '- '+(zh ? '来源' : 'Source')+' · '+item.sourceName,
    '- '+(zh ? '许可' : 'License')+' · '+(item.license ?? (zh ? '待核实' : 'Unverified')),
    '- '+(zh ? '原文' : 'Original')+' · '+(item.url ?? (zh ? '未提供' : 'Unavailable')),
    ...(item.snippet ? ['', '~~~', item.snippet, '~~~'] : [])]
}

function brief(items: KitItem[], language: 'zh' | 'en') {
  const zh = language === 'zh'
  const lines = [zh ? '# 设计选品' : '# Design kit', '',
    zh ? '请先评估兼容性并等我确认后再改代码或装依赖。'
      : 'Evaluate compatibility first and wait for my confirmation before changing code or installing dependencies.']
  for (const group of groups(items)) {
    lines.push('', '## '+group.label[language])
    lines.push(...group.entries.flatMap(item => itemLines(item,language)))
  }
  return lines.join('\n')
}

export function useDesignKit() {
  const items = ref<KitItem[]>([])
  const notice = ref<'full'|'storage'|'invalid'>()
  const key = computed(() => 'ui-manager:design-kit:v1:'+(project.value?.id || 'global'))
  watch(key, value => {
    notice.value = undefined
    try { items.value = restore(value) }
    catch (error) {
      items.value = []
      if (!(error instanceof SyntaxError)) notice.value = 'storage'
    }
  }, { immediate:true, flush:'sync' })
  function save(next: KitItem[]) {
    items.value = next
    notice.value = undefined
    try { localStorage.setItem(key.value,JSON.stringify(next)) }
    catch { notice.value = 'storage' }
  }
  const has = (id: string) => items.value.some(item => item.id === id)
  const remove = (id: string) => save(items.value.filter(item => item.id !== id))
  function toggle(item: KitItem) {
    if (!valid(item)) { notice.value = 'invalid'; return }
    if (has(item.id)) return remove(item.id)
    if (items.value.length >= 24) { notice.value = 'full'; return }
    save([...items.value,item])
  }
  const kit: DesignKitApi = {
    items, count:computed(() => items.value.length), has, toggle, remove, clear:() => save([]),
    exportBrief:language => brief(items.value.filter(valid),language),
  }
  return { ...kit, notice }
}
