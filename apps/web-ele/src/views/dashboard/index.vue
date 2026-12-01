<script lang="ts" setup>
import { computed } from 'vue';

import { ElButton, ElCard, ElDescriptions, ElDescriptionsItem } from 'element-plus';

import { roleNames } from '#/api/core/auth';
import { useAuthStore } from '#/store/auth';

const authStore = useAuthStore();
const greeting = computed(() => `Selamat datang, ${authStore.user?.displayName}.`);
</script>

<template>
  <div v-if="authStore.user" id="account" class="grid gap-6 md:grid-cols-2">
    <ElCard role="region" aria-labelledby="profile-heading">
      <template #header>
        <div>
          <p class="mb-2 text-xs font-bold tracking-wide text-primary uppercase">Ringkasan akun</p>
          <h2 id="profile-heading" class="m-0 text-lg font-semibold">Profil Anda</h2>
        </div>
      </template>
      <p id="greeting" class="text-muted-foreground">{{ greeting }}</p>
      <ElDescriptions :column="1" border>
        <ElDescriptionsItem label="Username">{{ authStore.user.username }}</ElDescriptionsItem>
        <ElDescriptionsItem label="Nama"><span id="display-name">{{ authStore.user.displayName }}</span></ElDescriptionsItem>
        <ElDescriptionsItem label="Peran"><span id="role">{{ roleNames[authStore.user.role] }}</span></ElDescriptionsItem>
        <ElDescriptionsItem v-if="authStore.user.unitId" label="Unit"><span id="unit-row"><span id="unit">{{ authStore.user.unitId }}</span></span></ElDescriptionsItem>
      </ElDescriptions>
    </ElCard>

    <ElCard v-if="authStore.isAdmin" id="admin-feature" role="region" aria-labelledby="admin-feature-heading" class="self-start">
      <template #header>
        <div>
          <p class="mb-2 text-xs font-bold tracking-wide text-primary uppercase">Administrasi</p>
          <h2 id="admin-feature-heading" class="m-0 text-lg font-semibold">Kelola akun</h2>
        </div>
      </template>
      <p class="mb-4 text-muted-foreground">Lihat akun, peran, unit, dan status aktif pengguna.</p>
      <ElButton tag="a" href="/admin.html" type="primary">Buka kelola akun</ElButton>
    </ElCard>
    <ElCard v-else id="future-feature" role="region" aria-labelledby="future-feature-heading" class="self-start">
      <template #header>
        <div>
          <p class="mb-2 text-xs font-bold tracking-wide text-primary uppercase">Fitur peran Anda</p>
          <h2 id="future-feature-heading" class="m-0 text-lg font-semibold">Segera tersedia</h2>
        </div>
      </template>
      <p class="text-muted-foreground">Fitur inventaris dan peminjaman akan tersedia pada story berikutnya.</p>
    </ElCard>
  </div>
</template>
