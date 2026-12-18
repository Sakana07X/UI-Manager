import { computed, onScopeDispose, ref, watch } from 'vue'
import { openLicenses, type Entry as PrivateEntry } from '../../assetBridge'
import { project } from '../../host'
import { paletteCommand, paletteSeeds } from '../../workbench/model'
import { byId, sources, catalog } from '../../components/references'
import { sources as iconSources } from '../../assets/source-index.json'
import type { DesignKitApi, KitItem, KitItemKind, KitTarget } from './types'

type Entry = typeof catalog.entries[number]
type Language = 'zh' | 'en'
export const packs = ['lucide','tabler','ph','heroicons']

export function iconSelection(id: string): KitItem {
  const sourceId = id.split(':')[0]!
  const { name, license } = iconSources[packs.indexOf(sourceId)]!
  return {
    id:'icon:'+id, kind:'icon', sourceId, sourceName:name, license, title:{ zh:id, en:id },
    snippet:'<UiIcon name="'+id+'" />',
  }
}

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
  private: { zh:'本地私有', en:'Local private' },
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

function safeUrl(raw: string): boolean {
  if (!/^https:\/\/[^/?#\s]/i.test(raw) || /[\s<>\p{Cc}\p{Cs}]|~~~/u.test(raw)) return false
  try {
    const url = new URL(raw)
    const host = url.hostname.replace(/\.+$/, '')
    if (url.username || url.password || /(^|\.)(localhost|local)$/.test(host)) return false
    if (!host.startsWith('[') && (!host.includes('.') || /[^a-z0-9.-]/.test(host))) return false
    if (/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168)\./.test(host)) return false
    if (/^\[(?:::|f[cd]|fe[89ab])/.test(host)) return false
    const embeddedPath = /(?:^|[^\p{L}\p{N}_])\//u
    const parts = [url.pathname.slice(1), url.search, url.hash]
    if (parts.some(part => embeddedPath.test(part) || embeddedPath.test(decodeURIComponent(part)))) return false
    if ([...url.searchParams].some(([key,value]) => embeddedPath.test(key) || embeddedPath.test(value))) return false
    // URL normalizes dot segments away, so check the original input as well.
    const localPath = /\\|[a-z]:\/|\/@fs(?:[/?#&]|$)|(?:^|[/?#&=])\.\.(?:[/?#&]|$)/i
    return [raw.slice('https://'.length), url.pathname, url.search, url.hash].every(part => {
      const decoded = decodeURIComponent(part)
      return !localPath.test(part) && !localPath.test(decoded) && !/\p{Cc}|%[\da-f]{2}/iu.test(decoded)
    })
  } catch {
    return false
  }
}

function plain(value: unknown, published?: string): value is string {
  if (typeof value !== 'string' || !value.trim() || /\\|~~~|\0|\p{Cs}|\bfile:\//iu.test(value)) return false
  if (value === published && !/https?:\/\//i.test(value)) return true
  const text = value
    .replace(/https?:\/\/[^\s<>"'，。；、！？：,;(){}]+/gi, url => safeUrl(url) ? ' ' : url)
    .replace(/<\/[a-z][\w:.-]*\s*>|\/>|@ui-manager\/components(?:\/style\.css)?/gi, ' ')
  return !text.replace(/\s\/\s/g,' ').includes('/')
}

function localized(value: unknown, published?: KitItem['title']) {
  return !!value && typeof value === 'object' && 'zh' in value && 'en' in value &&
    plain(value.zh,published?.zh) && plain(value.en,published?.en)
}

const privateAuthor = /^[\p{L}\p{M}\p{N} .@()·'’_,&-]{1,256}$/u
export function privateSelection(entry:PrivateEntry):KitItem {
  const {scope,id,kind,author,license}=entry
  return {id:'private:'+scope+':'+kind+':'+id, kind:'private',sourceId:scope,
    sourceName:privateAuthor.test(author)?author:'—',license,title:{zh:id,en:id}}
}

export function privateLabel(item:KitItem,language:Language) {
  const local=item.sourceId==='project'
  return language==='zh' ? '本地私有 · '+(local?'项目':'全局') : 'Local private · '+(local?'Project':'Global')
}
export const privateWarning={zh:'仅本地有效，未经审核不得分发。',en:'Local only. Do not redistribute without review.'}

function validPrivate(item:KitItem) {
  const match=/^private:(project|global):[a-z][a-z0-9-]{0,95}:((?:custom:)?[a-z][a-z0-9-]{0,95})$/.exec(item.id)
  return match && item.sourceId===match[1] && item.title?.zh===match[2] && item.title.en===match[2] &&
    typeof item.sourceName==='string' && (item.sourceName==='—' || privateAuthor.test(item.sourceName)) &&
    !!item.license && ['owned',...openLicenses].includes(item.license) &&
    item.summary===undefined && item.snippet===undefined && item.url===undefined
}

function valid(value: unknown): value is KitItem {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  if (!plain(item.id) || !plain(item.sourceId)) return false
  if (item.kind==='private') return !!validPrivate(value as KitItem)
  if (item.id.startsWith('private:')) return false
  const entry = byId.get(item.id)
  return plain(item.sourceName,sources.get(item.sourceId)?.name) &&
    plain(item.kind) && Object.hasOwn(labels,item.kind) && localized(item.title,entry?.title) &&
    (item.summary === undefined || localized(item.summary,entry?.recommendation)) &&
    (item.license === undefined || plain(item.license)) &&
    (item.snippet === undefined || plain(item.snippet)) &&
    (item.url === undefined || (typeof item.url === 'string' && safeUrl(item.url)))
}

function restore(key: string): KitItem[] {
  const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
  if (!Array.isArray(data) || data.length > 24 || !data.every(valid)) return []
  return new Set(data.map(item => item.id)).size === data.length ? data : []
}

function itemLines(item: KitItem, language: Language) {
  const zh = language === 'zh'
  if(item.kind==='private')return ['', '### '+item.title[language], '',privateLabel(item,language)+' · '+item.id,
    (zh?'作者':'Author')+' · '+item.sourceName+' · '+item.license,privateWarning[language]]
  return ['', '### '+item.title[language], '',
    ...(item.summary ? [item.summary[language], ''] : []),
    '- ID · '+item.id,
    '- '+(zh ? '来源' : 'Source')+' · '+item.sourceName,
    '- '+(zh ? '许可' : 'License')+' · '+(item.license ?? (zh ? '待核实' : 'Unverified')),
    '- '+(zh ? '原文' : 'Original')+' · '+(item.url ?? (zh ? '未提供' : 'Unavailable')),
    ...(item.snippet ? ['', '~~~', item.snippet, '~~~'] : [])]
}

function brief(items: KitItem[], language: Language, executable?: KitTarget) {
  const zh = language === 'zh'
  const lines = [zh ? '# 设计选品' : '# Design kit', '',
    zh ? '请先评估兼容性并等我确认后再改代码或装依赖。'
      : 'Evaluate compatibility first and wait for my confirmation before changing code or installing dependencies.']
  if (executable) lines.push('', ...instructions(zh,executable,items))
  for (const group of groups(items)) {
    lines.push('', '## '+group.label[language])
    lines.push(...group.entries.flatMap(item => itemLines(item,language)))
  }
  return lines.join('\n')
}

function webInstructions(zh:boolean, html:boolean, items:KitItem[]) {
  const source = items.map(item=>byId.get(item.id)).find(entry=>entry?.palette) ?? catalog.entries.find(entry=>entry.palette)!
  const guide = html
    ? (zh ? '在静态 HTML 项目中运行 `ui-manager build`，检查生成的页面与 tokens.css。'
      : 'Run `ui-manager build` in the static HTML project. Inspect the generated pages and tokens.css.')
    : (zh ? '在任意 Web 框架中引入 tokens.css，使用 --ui-* CSS 变量。React 和 Svelte 编译器仍在规划中（planned）。'
      : 'Import tokens.css and use --ui-* CSS variables with any web framework. React and Svelte compilers are planned.')
  return [html ? '## HTML' : '## Web', '',
    zh ? '离线查阅设计依据，试算双主题，再确认改动范围。' : 'Look up guidance offline, preview both themes and confirm the scope.',
    '`ui-manager knowledge search --framework web --query contrast --json`',
    ...(html ? [] : ['`ui-manager knowledge search --framework css --query motion --json`']),
    (zh ? '配色示例' : 'Example palette')+' · '+source.title[zh?'zh':'en'],
    '`'+paletteCommand(paletteSeeds(source))+'`', guide]
}

function instructions(zh: boolean, output:KitTarget, items:KitItem[]) {
  if (output!=='vue3') return webInstructions(zh,output==='html',items)
  return zh ? [
    '## Vue 3 · 核验与实施',
    '用 `ui-manager compose --page PAGE --query orders --json` 预览布局，核对 @ui-manager/components 依赖。',
    '1. 在项目根目录只读核验。将 PAGE 替换为已保存的页面 ID，运行 `ui-manager context --page PAGE --json`，或用 MCP `context` 传入 pageId。核对来源、许可和项目图标库。',
    '2. 将 `{}` 通过标准输入交给 `ui-manager studio read --stdin --json`，读取 revision 和 draft。仅在内存中调整草稿，将 base（revision）和 draft 组成 JSON，通过标准输入交给 `ui-manager studio preview --stdin --json`。',
    '3. 展示差异和依赖清单，等待用户明确确认。确认后才可修改代码或安装依赖。',
    '4. 运行 `ui-manager build`，再运行 `ui-manager check --all`，报告检查结果。',
  ] : [
    '## Vue 3 · Verification and implementation',
    'Preview the layout with `ui-manager compose --page PAGE --query orders --json` and check @ui-manager/components dependencies.',
    '1. Start read-only in the project root. Replace PAGE with a saved page ID in `ui-manager context --page PAGE --json`, or call MCP `context` with pageId. Check sources, licenses and the active icon pack.',
    '2. Pipe `{}` to `ui-manager studio read --stdin --json` to get revision and draft. Edit the draft in memory. Pipe JSON with base (revision) and draft to `ui-manager studio preview --stdin --json`.',
    '3. Show the diff and dependencies. Wait for explicit user approval before editing code or installing dependencies.',
    '4. Run `ui-manager build`, then `ui-manager check --all`. Report the results.',
  ]
}

function target(items: KitItem[]) {
  const entries = items.map(item => byId.get(item.id))
  const scenario = entries.find(entry => entry?.kind === 'scenario')
  const layout = entries.find(entry => entry?.kind === 'layout' && entry.sections?.length &&
    entry.appliesTo?.some(id => scenario ? scenario.id === id : byId.get(id)?.kind === 'scenario'))
  const id = scenario?.id ?? layout?.appliesTo?.find(id => byId.get(id)?.kind === 'scenario')
  if (id) return { id, layoutId:layout?.id }
}

function summary(items: KitItem[], language: Language) {
  const warning=items.some(item=>item.kind==='private')?privateWarning[language]+' ':''
  return warning+groups(items).map(group => group.label[language]+' · '+
    group.entries.map(item => item.kind==='private'
      ? [privateLabel(item,language),item.title[language],item.sourceName,item.license].join(' · ')
      : item.title[language]).join(language === 'zh' ? '、' : ', ')).join(' · ')
    .replace(/[<>{}\p{Cc}]/gu,' ').replace(/\s+/g,' ').trim()
}

export function appendGoal(goal: string, addition: string) {
  goal = goal.replace(/\p{Cs}/gu,'\uFFFD')
  if (!addition || /\p{Cs}/u.test(addition) || goal.split('\n').includes(addition)) return goal
  const encoder = new TextEncoder()
  let remaining = 1024 - encoder.encode(goal).length - (goal ? 1 : 0)
  let line = ''
  for (const char of addition) {
    remaining -= encoder.encode(char).length
    if (remaining < 0) break
    line += char
  }
  return line ? (goal ? goal+'\n' : '')+line : goal
}

type Rejection = 'full'|'storage'|'invalid'
function createDesignKit() {
  const items = ref<KitItem[]>([])
  const change = ref<'added'|'removed'>()
  const notice = ref<{id:number; reason:Rejection}>()
  let serial = 0
  const reject = (reason:Rejection) => { notice.value = {id:++serial,reason} }
  const key = computed(() => 'ui-manager:design-kit:v1:'+(project.value?.id || 'global'))
  watch(key, value => {
    notice.value = undefined
    change.value = undefined
    try { items.value = restore(value) }
    catch (error) {
      items.value = []
      if (!(error instanceof SyntaxError)) reject('storage')
    }
  }, { immediate:true, flush:'sync' })
  function save(next: KitItem[]) {
    change.value = next.length > items.value.length ? 'added' : 'removed'
    items.value = next
    notice.value = undefined
    try { localStorage.setItem(key.value,JSON.stringify(next)) }
    catch { reject('storage') }
  }
  const has = (id: string) => items.value.some(item => item.id === id)
  const remove = (id: string) => save(items.value.filter(item => item.id !== id))
  function toggle(item: KitItem) {
    if (!valid(item)) return reject('invalid')
    if (has(item.id)) return remove(item.id)
    if (items.value.length >= 24) return reject('full')
    save([...items.value,item])
  }
  const kit: DesignKitApi = {
    items, count:computed(() => items.value.length), has, toggle, remove, clear:() => save([]),
    exportBrief:language => brief(items.value.filter(valid),language),
    exportExecutableBrief:(language,output='vue3') => brief(items.value.filter(valid),language,output),
    studioTarget:() => target(items.value),
    studioGoalSummary:language => summary(items.value.filter(valid),language),
  }
  return { ...kit, notice, change }
}

const shared = createDesignKit()
export function useDesignKit() {
  return shared
}
