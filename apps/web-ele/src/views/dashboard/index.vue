<script lang="ts" setup>
import type { AnalysisOverviewItem, WorkbenchQuickNavItem } from '@vben/common-ui';

import { computed, h, onMounted, ref, watch, type Component } from 'vue';

import {
  AnalysisChartCard,
  AnalysisOverview,
  VbenAvatar,
  WorkbenchQuickNav,
} from '@vben/common-ui';
import {
  BookOpenText,
  CircleCheckBig,
  CircleX,
  InspectionPanel,
  LockKeyhole,
  Settings,
  UserRoundPen,
} from '@vben/icons';

import { ElAlert, ElButton, ElDescriptions, ElDescriptionsItem } from 'element-plus';

import { apiRequest, ApiError, roleNames, validUser, type User } from '#/api/core/auth';
import { listAudit } from '#/api/core/admin';
import { useAuthStore } from '#/store/auth';

const authStore = useAuthStore();
const greeting = computed(() => `Selamat datang, ${authStore.user?.displayName}.`);
const canRegisterAsset = computed(() =>
  authStore.user?.role === 'STAFF_LAPANGAN' || authStore.user?.role === 'SUPERVISOR_SARPRAS',
);
const isBorrower = computed(() => authStore.user?.role === 'UNIT_PEMINJAM');
const summary = ref<{ active: number; admins: number; inactive: number; total: number }>();
const auditCount = ref(0);
const summaryLoading = ref(false);
const summaryError = ref('');

// AnalysisOverview tidak punya prop warna ikon; bungkus ikonnya dengan warna semantik.
const tint = (icon: Component, color: string) => () => h(icon, { style: { color } });

const kpiItems = computed<AnalysisOverviewItem[]>(() => {
  if (!summary.value) return [];
  const total = summary.value.total;
  return [
    { icon: tint(UserRoundPen, '#b52b19'), title: 'Total akun', value: total, totalTitle: 'Akun terdaftar', totalValue: total },
    { icon: tint(CircleCheckBig, '#1a6b2f'), title: 'Akun aktif', value: summary.value.active, totalTitle: 'Dari total akun', totalValue: total },
    { icon: tint(CircleX, '#a4262c'), title: 'Akun nonaktif', value: summary.value.inactive, totalTitle: 'Dari total akun', totalValue: total },
    { icon: tint(LockKeyhole, '#b52b19'), title: 'Super Admin', value: summary.value.admins, totalTitle: 'Dari total akun', totalValue: total },
  ];
});

const quickNav = computed<WorkbenchQuickNavItem[]>(() => [
  { icon: InspectionPanel, title: 'Dashboard', url: '/dashboard.html', color: '#b52b19' },
  { icon: Settings, title: 'Kelola akun', url: '/admin.html', color: '#b52b19' },
  { icon: BookOpenText, title: 'Audit log', url: '/admin.html', color: '#b52b19' },
]);

async function loadSummary() {
  if (summaryLoading.value) return;
  summaryLoading.value = true;
  summaryError.value = '';
  try {
    const [userBody, auditBody] = await Promise.all([
      apiRequest<{ users: User[] }>('/admin/users'),
      listAudit(),
    ]);
    if (!Array.isArray(userBody.users) || !userBody.users.every(validUser)) throw new Error('Invalid user list');
    const users = userBody.users;
    summary.value = {
      active: users.filter((user) => user.isActive).length,
      admins: users.filter((user) => user.role === 'SUPER_ADMIN').length,
      inactive: users.filter((user) => !user.isActive).length,
      total: users.length,
    };
    auditCount.value = Array.isArray(auditBody.events) ? auditBody.events.length : 0;
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) {
      window.location.replace('/login.html');
      return;
    }
    summaryError.value = 'Ringkasan akun tidak dapat dimuat.';
  } finally {
    summaryLoading.value = false;
  }
}

function open(url?: string) {
  if (url) window.location.assign(url);
}

onMounted(() => {
  if (authStore.isAdmin) void loadSummary();
});
watch(() => authStore.isAdmin, (isAdmin) => {
  if (isAdmin && !summary.value) void loadSummary();
});
</script>

<template>
  <div v-if="authStore.user" id="account" class="grid gap-6 p-4 lg:p-6">
    <section class="card-box flex flex-wrap items-center gap-4 p-5" aria-labelledby="greeting">
      <VbenAvatar :alt="authStore.user.displayName" class="size-16 shrink-0" />
      <div class="min-w-0">
        <p class="text-xs font-semibold tracking-wide text-primary uppercase">Dashboard</p>
        <h1 id="greeting" class="mt-1 text-2xl font-semibold">{{ greeting }}</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          {{ roleNames[authStore.user.role] }}<template v-if="authStore.user.unitId"> · Unit {{ authStore.user.unitId }}</template>
        </p>
      </div>
      <dl v-if="summary" class="ml-auto flex gap-8 text-right">
        <div>
          <dt class="text-xs text-muted-foreground">Akun</dt>
          <dd class="text-2xl font-semibold">{{ summary.total }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted-foreground">Peristiwa audit</dt>
          <dd class="text-2xl font-semibold">{{ auditCount }}</dd>
        </div>
      </dl>
    </section>

    <ElAlert v-if="summaryError" type="error" :closable="false" show-icon>{{ summaryError }}</ElAlert>

    <AnalysisOverview v-if="authStore.isAdmin && kpiItems.length" :items="kpiItems" />

    <div class="grid items-start gap-6 lg:grid-cols-2">
      <AnalysisChartCard role="region" title="Profil Anda" aria-labelledby="profile-heading">
        <h2 id="profile-heading" class="visually-hidden">Profil Anda</h2>
        <ElDescriptions :column="1" border>
          <ElDescriptionsItem label="Username">{{ authStore.user.username }}</ElDescriptionsItem>
          <ElDescriptionsItem label="Nama"><span id="display-name">{{ authStore.user.displayName }}</span></ElDescriptionsItem>
          <ElDescriptionsItem label="Peran"><span id="role">{{ roleNames[authStore.user.role] }}</span></ElDescriptionsItem>
          <ElDescriptionsItem v-if="authStore.user.unitId" label="Unit">
            <span id="unit-row"><span id="unit">{{ authStore.user.unitId }}</span></span>
          </ElDescriptionsItem>
        </ElDescriptions>
      </AnalysisChartCard>

      <div v-if="authStore.isAdmin" class="grid content-start gap-6">
        <WorkbenchQuickNav title="Menu cepat" :items="quickNav" @click="(item) => open(item.url)" />
        <AnalysisChartCard id="admin-feature" role="region" title="Administrasi" aria-labelledby="admin-feature-heading">
          <h2 id="admin-feature-heading" class="visually-hidden">Kelola akun</h2>
          <p class="mb-4 text-sm text-muted-foreground">Lihat akun, peran, unit, dan status aktif pengguna.</p>
          <ElButton type="primary" @click="open('/admin.html')">Buka kelola akun</ElButton>
        </AnalysisChartCard>
        <AnalysisChartCard id="room-feature" role="region" title="Master ruangan" aria-labelledby="room-feature-heading">
          <h2 id="room-feature-heading" class="visually-hidden">Master ruangan</h2>
          <p class="mb-4 text-sm text-muted-foreground">Lihat daftar ruangan beserta lokasi, kapasitas, dan penanggung jawabnya.</p>
          <ElButton type="primary" @click="open('/rooms.html')">Lihat master ruangan</ElButton>
        </AnalysisChartCard>
        <AnalysisChartCard id="available-feature" role="region" title="Cari aset tersedia" aria-labelledby="available-feature-heading">
          <h2 id="available-feature-heading" class="visually-hidden">Cari aset tersedia</h2>
          <p class="mb-4 text-sm text-muted-foreground">Lihat aset yang tersedia pada rentang waktu yang Anda butuhkan.</p>
          <ElButton type="primary" @click="open('/available.html')">Cari aset tersedia</ElButton>
        </AnalysisChartCard>
      </div>

      <div v-else class="grid content-start gap-6">
        <AnalysisChartCard id="room-feature" role="region" title="Master ruangan" aria-labelledby="room-feature-heading">
          <h2 id="room-feature-heading" class="visually-hidden">Master ruangan</h2>
          <p class="mb-4 text-sm text-muted-foreground">Lihat daftar ruangan beserta lokasi, kapasitas, dan penanggung jawabnya.</p>
          <ElButton type="primary" @click="open('/rooms.html')">Lihat master ruangan</ElButton>
        </AnalysisChartCard>
        <AnalysisChartCard id="available-feature" role="region" title="Cari aset tersedia" aria-labelledby="available-feature-heading">
          <h2 id="available-feature-heading" class="visually-hidden">Cari aset tersedia</h2>
          <p class="mb-4 text-sm text-muted-foreground">Lihat aset yang tersedia pada rentang waktu yang Anda butuhkan.</p>
          <ElButton type="primary" @click="open('/available.html')">Cari aset tersedia</ElButton>
        </AnalysisChartCard>
<AnalysisChartCard v-if="isBorrower" id="loan-feature" role="region" title="Peminjaman aset" aria-labelledby="loan-feature-heading">
          <h2 id="loan-feature-heading" class="visually-hidden">Peminjaman aset</h2>
          <p class="mb-4 text-sm text-muted-foreground">Ajukan peminjaman dari hasil pencarian aset tersedia dan lihat status pengajuan Anda.</p>
          <ElButton type="primary" @click="open('/available.html')">Ajukan peminjaman</ElButton>
        </AnalysisChartCard>
        <AnalysisChartCard v-if="canRegisterAsset" id="approval-feature" role="region" title="Antrean persetujuan" aria-labelledby="approval-feature-heading">
          <h2 id="approval-feature-heading" class="visually-hidden">Antrean persetujuan</h2>
          <p class="mb-4 text-sm text-muted-foreground">Setujui atau tolak pengajuan peminjaman atas aset yang menjadi tanggung jawab Anda.</p>
          <ElButton type="primary" @click="open('/approvals.html')">Lihat antrean persetujuan</ElButton>
        </AnalysisChartCard>
        <AnalysisChartCard v-if="canRegisterAsset" id="asset-feature" role="region" title="Pendaftaran aset" aria-labelledby="asset-feature-heading">
          <h2 id="asset-feature-heading" class="visually-hidden">Pendaftaran aset</h2>
          <p class="mb-4 text-sm text-muted-foreground">Daftarkan aset baru dengan nomor unik, kategori, lokasi, unit, dan penanggung jawab.</p>
          <ElButton type="primary" @click="open('/assets.html')">Daftarkan aset</ElButton>
        </AnalysisChartCard>
      </div>
    </div>
  </div>
</template>

