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
      { path: 'rooms.html', component: () => import('#/views/rooms/index.vue'), meta: { title: 'Master ruangan' } },
      { path: 'available.html', component: () => import('#/views/available/index.vue'), meta: { title: 'Cari aset tersedia' } },
      { path: 'approvals.html', component: () => import('#/views/approvals/index.vue'), meta: { title: 'Antrean persetujuan' } },
    ],
  },
];

export { routes };

