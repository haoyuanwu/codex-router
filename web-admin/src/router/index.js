import { createRouter, createWebHashHistory } from 'vue-router';
import Layout from '../layout/Index.vue';

const routes = [
  {
    path: '/',
    component: Layout,
    redirect: '/sessions',
    children: [
      {
        path: 'sessions',
        name: 'Sessions',
        component: () => import('../views/sessions/Index.vue'),
        meta: { title: '会话监控', icon: 'Monitor' },
      },
      {
        path: 'dashboard',
        name: 'Dashboard',
        component: () => import('../views/dashboard/Index.vue'),
        meta: { title: '使用统计', icon: 'DataAnalysis' },
      },
      {
        path: 'subscriptions',
        name: 'Subscriptions',
        component: () => import('../views/subscriptions/Index.vue'),
        meta: { title: 'ChatGPT 额度', icon: 'User' },
      },
      {
        path: 'models',
        name: 'Models',
        component: () => import('../views/models/Index.vue'),
        meta: { title: '模型管理', icon: 'FolderOpened' },
      },
    ],
  },
  { path:'/:pathMatch(.*)*', redirect:'/sessions' },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export default router;
