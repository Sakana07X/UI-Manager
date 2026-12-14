import {createApp} from 'vue'
import {createRouter, createWebHashHistory} from 'vue-router'
import App from './App.vue'
import OrdersView from './views/OrdersView.vue'
import OrderDetailView from './views/OrderDetailView.vue'
import './ui-gen/tokens.css'
import './ui-gen/layout.css'
import './ui-gen/transitions.css'
import './main.css'

const router = createRouter({
  history:createWebHashHistory(),
  routes:[
    {path:'/',redirect:'/orders'},
    {path:'/orders',name:'orders-list',component:OrdersView},
    {path:'/orders/:id',name:'order-detail',component:OrderDetailView,props:true},
  ],
  scrollBehavior(_, __, saved) {
    return saved ?? {top:0}
  },
})
// Demo role only; keep the read-only session across shell and programmatic navigation.
router.beforeEach((to, from) => {
  if (from.query.role === 'viewer' && to.query.role !== 'viewer') {
    return {path:to.path, query:{...to.query,role:'viewer'}, hash:to.hash}
  }
})
createApp(App).use(router).mount('#app')
