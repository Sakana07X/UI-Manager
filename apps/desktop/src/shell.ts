import { computed } from 'vue'
import { t } from './preferences'
import ConnectView from './views/ConnectView.vue'
import brief from '../.ui-manager.json'

declare module 'vue-router' {
  interface RouteMeta {
    title?: () => string
  }
}

const views = {
  connect: { component: ConnectView, en: 'Workspace', icon: 'folder' },
  studio: { component: () => import('./views/StudioView.vue'), en: 'Page studio', icon: 'studio' },
  agent: { component: () => import('./views/AgentView.vue'), en: 'Connect agent', icon: 'terminal' },
  library: { component: () => import('./views/LibraryView.vue'), en: 'Design library', icon: 'library' },
  sources: { component: () => import('./views/SourcesView.vue'), en: 'Private library & sources', icon: 'palette' },
  settings: { component: () => import('./views/SettingsView.vue'), en: 'Settings & updates', icon: 'settings' },
  review: { component: () => import('./views/ReviewView.vue'), en: 'Review', icon: 'review' },
} as const

export const routes = brief.pages.map(page => {
  if (!Object.hasOwn(views, page.id)) throw new Error('Unknown desktop page: ' + page.id)
  const id = page.id as keyof typeof views
  return { name: id, path: page.route, component: views[id].component, meta: { title: () => t(page.title, views[id].en) } }
})

const groupNames = { 工作流:'Workflow', 资产库:'Assets', 系统:'System' } as const
function knownGroup(name: string): name is keyof typeof groupNames {
  return Object.hasOwn(groupNames, name)
}

export const navigation = computed(() => {
  const links = brief.appShell.navigation.map(link => {
    const page = routes.find(item => item.path === link.route)
    if (!page) throw new Error('Unknown navigation target')
    const { icon, en } = views[page.name]
    return { id: page.name, path: page.path, title: t(link.label, en), icon, group: link.group }
  })
  const groups = new Map<string, typeof links>()
  for (const link of links) {
    if (!groups.has(link.group)) groups.set(link.group, [])
    groups.get(link.group)!.push(link)
  }
  return Array.from(groups, ([name, items]) => ({
    title: knownGroup(name) ? t(name, groupNames[name]) : name, items, system: name === '系统',
  }))
})
