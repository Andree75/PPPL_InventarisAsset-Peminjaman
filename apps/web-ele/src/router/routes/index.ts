import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/dashboard.html' },
  { path: '/login.html', component: () => import('#/views/authentication/login.vue'), meta: { title: 'Masuk' } },
  { path: '/index.html', redirect: '/' },
  {
    path: '/',
    component: () => import('#/layouts/basic.vue'),
    children: [
      { path: 'dashboard.html', component: () => import('#/views/dashboard/index.vue'), meta: { title: 'Dashboard' } },
      { path: 'admin.html', component: () => import('#/views/admin/index.vue'), meta: { title: 'Kelola akun' } },
      { path: 'assets.html', component: () => import('#/views/assets/index.vue'), meta: { title: 'Daftarkan aset' } },
    ],
  },
];

export { routes };
