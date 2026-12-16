import { computed, type Component } from 'vue'
import { t } from './preferences'
import ConnectView from './views/ConnectView.vue'
import brief from '../.ui-manager.json'

// Workspace loads immediately. Other routes use explicit lazy imports.
const views = {
  connect: { component: ConnectView, label: () => t('项目工作区', 'Workspace') },
  studio: { component: () => import('./views/StudioView.vue'), label: () => t('页面工作台', 'Page studio') },
  library: { component: () => import('./views/LibraryView.vue'), label: () => t('设计库', 'Design library') },
  review: { component: () => import('./views/ReviewView.vue'), label: () => t('页面批注', 'Review') }
} satisfies Record<string, { component: Component | (() => Promise<{default: Component}>); label: () => string }>

export const routes = brief.pages.map(page => {
  if (!Object.hasOwn(views, page.id)) throw new Error('Unknown desktop page: ' + page.id)
  const id = page.id as keyof typeof views
  return { name: id, path: page.route, component: views[id].component }
})
export const navigation = computed(() => brief.appShell.navigation.map(link => {
  const page = routes.find(item => item.path === link.route)
  if (!page) throw new Error('Unknown navigation target')
  return { id: page.name, path: page.path, title: views[page.name].label() }
}))
