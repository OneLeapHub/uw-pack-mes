import { createRouter, createWebHistory } from 'vue-router';
import { useSessionStore } from '@/shared/stores/session';
import LoginView from './views/LoginView.vue';
import HomeView from './views/HomeView.vue';
import WarehouseH5View from './views/WarehouseH5View.vue';
import QualityH5View from './views/QualityH5View.vue';
import ManagerH5View from './views/ManagerH5View.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/h5/login', name: 'h5-login', component: LoginView, meta: { public: true } },
    { path: '/h5', name: 'h5-home', component: HomeView },
    { path: '/h5/warehouse', name: 'h5-warehouse', component: WarehouseH5View, meta: { roles: ['warehouse'] } },
    { path: '/h5/quality', name: 'h5-quality', component: QualityH5View, meta: { roles: ['quality'] } },
    { path: '/h5/manager', name: 'h5-manager', component: ManagerH5View, meta: { roles: ['manager'] } },
    { path: '/:pathMatch(.*)*', redirect: '/h5' },
  ],
});

router.beforeEach(async (to) => {
  const session = useSessionStore();
  await session.ensureLoaded();
  if (to.meta.public) {
    if (session.user && to.path === '/h5/login') {
      return session.user.roleCode === 'warehouse'
        ? '/h5/warehouse'
        : session.user.roleCode === 'quality'
          ? '/h5/quality'
          : session.user.roleCode === 'manager'
            ? '/h5/manager'
            : '/h5';
    }
    return true;
  }
  if (!session.user) return { path: '/h5/login' };
  const role = session.user.roleCode;
  const roles = to.meta.roles as string[] | undefined;
  if (roles && !roles.includes(role)) return '/h5';
  if (role === 'warehouse' && to.path === '/h5') return '/h5/warehouse';
  if (role === 'quality' && to.path === '/h5') return '/h5/quality';
  if (role === 'manager' && to.path === '/h5') return '/h5/manager';
  return true;
});