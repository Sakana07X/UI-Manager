import type { Ref } from 'vue'

export type KitItemKind = 'style' | 'layout' | 'component' | 'motion' | 'icon' | 'reference'
export type KitItem = {
  id: string
  kind: KitItemKind
  sourceId: string
  sourceName: string
  title: { zh: string; en: string }
  summary?: { zh: string; en: string }
  snippet?: string
  url?: string
  license?: string
}
export type DesignKitApi = {
  items: Readonly<Ref<KitItem[]>>
  count: Readonly<Ref<number>>
  has: (id: string) => boolean
  toggle: (item: KitItem) => void
  remove: (id: string) => void
  clear: () => void
  exportBrief: (language: 'zh' | 'en') => string
  exportExecutableBrief: (language: 'zh' | 'en') => string
  studioTarget: () => { id:string; layoutId?:string } | undefined
  studioGoalSummary: (language: 'zh' | 'en') => string
}
