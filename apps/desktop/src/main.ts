import './preferences'
import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import { routes } from './shell'
import './ui-gen/tokens.css'
import './ui-gen/layout.css'
import './ui-gen/transitions.css'
import '@ui-manager/components/style.css'
import './main.css'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    ...routes,
    { path: '/', redirect: '/connect' },
    { path: '/gallery', redirect: '/library' },
    { path: '/preview', redirect: '/review' },
    { path: '/:pathMatch(.*)*', redirect: '/connect' },
  ],
  scrollBehavior(to, from) {
    if (to.name !== from.name) document.querySelector('.ui-shell > main')?.scrollTo({ top: 0, behavior: 'instant' })
    return false
  },
})
createApp(App).use(router).mount('#app')
void router.isReady().then(() => {
  const splash = document.getElementById('app-splash')
  if (!splash) return
  if (matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches) return splash.remove()
  setTimeout(() => {
    splash.dataset.leaving = 'true'
    setTimeout(() => splash.remove(), 220)
  }, Math.max(0, 200 - performance.now()))
})
