import { createRouter, createWebHashHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  { path: '/', name: 'service', component: () => import('@renderer/views/service-page.vue') },
  { path: '/console', name: 'console', component: () => import('@renderer/views/console-page.vue') },
  { path: '/access', name: 'access', component: () => import('@renderer/views/access-page.vue') },
  { path: '/data', name: 'data', component: () => import('@renderer/views/data-page.vue') },
  { path: '/settings', name: 'settings', component: () => import('@renderer/views/settings-page.vue') },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
})

export default router
