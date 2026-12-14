import type { Component } from 'vue'
import { computed } from 'vue'
import { t } from './preferences'
import ConnectView from './views/ConnectView.vue'
import StudioView from './views/StudioView.vue'
import LibraryView from './views/LibraryView.vue'
import ReviewView from './views/ReviewView.vue'
import brief from '../.ui-manager.json'

// Configuration selects among explicitly imported pages; it is not a module loader.
const views = {
  connect: { component: ConnectView, label: () => t('项目工作区', 'Workspace') },
  studio: { component: StudioView, label: () => t('页面编排', 'Studio') },
  library: { component: LibraryView, label: () => t('设计库', 'Design library') },
  review: { component: ReviewView, label: () => t('页面批注', 'Review') }
} satisfies Record<string, {component: Component; label: () => string}>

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
