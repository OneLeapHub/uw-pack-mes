import { createRouter, createWebHistory } from 'vue-router';
import { useSessionStore } from '@/shared/stores/session';
import LoginView from './views/LoginView.vue';
import HomeView from './views/HomeView.vue';
import AdminView from './views/AdminView.vue';
import LeaderView from './views/LeaderView.vue';
import StatsView from './views/StatsView.vue';
import ManagerView from './views/ManagerView.vue';
import WarehouseView from './views/WarehouseView.vue';
import QualityView from './views/QualityView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'pc-login', component: LoginView, meta: { public: true } },
    { path: '/', name: 'pc-home', component: HomeView },
    { path: '/admin', name: 'pc-admin', component: AdminView, meta: { roles: ['admin'] } },
    { path: '/leader', name: 'pc-leader', component: LeaderView, meta: { roles: ['leader'] } },
    { path: '/stats', name: 'pc-stats', component: StatsView, meta: { roles: ['statistician'] } },
    { path: '/manager', name: 'pc-manager', component: ManagerView, meta: { roles: ['manager'] } },
    { path: '/warehouse', name: 'pc-warehouse', component: WarehouseView, meta: { roles: ['warehouse'] } },
    { path: '/quality', name: 'pc-quality', component: QualityView, meta: { roles: ['quality'] } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

router.beforeEach(async (to) => {
  const session = useSessionStore();
  await session.ensureLoaded();
  if (to.meta.public) {
    if (session.user && to.path === '/login') return '/';
    return true;
  }
  if (!session.user) return { path: '/login', query: { redirect: to.fullPath } };
  const roles = to.meta.roles as string[] | undefined;
  if (roles && !roles.includes(session.user.roleCode)) return '/';
  return true;
});