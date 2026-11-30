<script lang="ts" setup>
import { computed } from 'vue';

import { roleNames } from '#/api/core/auth';
import { useAuthStore } from '#/store/auth';

const authStore = useAuthStore();
const greeting = computed(() => `Selamat datang, ${authStore.user?.displayName}.`);
</script>

<template>
  <div v-if="authStore.user" id="account" class="dashboard-grid">
    <section class="panel" aria-labelledby="profile-heading">
      <p class="eyebrow">Ringkasan akun</p>
      <h2 id="profile-heading">Profil Anda</h2>
      <p id="greeting" class="lead">{{ greeting }}</p>
      <dl class="profile-list">
        <div><dt>Username</dt><dd>{{ authStore.user.username }}</dd></div>
        <div><dt>Nama</dt><dd id="display-name">{{ authStore.user.displayName }}</dd></div>
        <div><dt>Peran</dt><dd id="role">{{ roleNames[authStore.user.role] }}</dd></div>
        <div v-if="authStore.user.unitId" id="unit-row"><dt>Unit</dt><dd id="unit">{{ authStore.user.unitId }}</dd></div>
      </dl>
    </section>
    <section v-if="authStore.isAdmin" id="admin-feature" class="panel feature-panel" aria-labelledby="admin-feature-heading">
      <p class="eyebrow">Administrasi</p>
      <h2 id="admin-feature-heading">Kelola akun</h2>
      <p>Lihat akun, peran, unit, dan status aktif pengguna.</p>
      <a class="button-link" href="/admin.html">Buka kelola akun</a>
    </section>
    <section v-else id="future-feature" class="panel feature-panel" aria-labelledby="future-feature-heading">
      <p class="eyebrow">Fitur peran Anda</p>
      <h2 id="future-feature-heading">Segera tersedia</h2>
      <p>Fitur inventaris dan peminjaman akan tersedia pada story berikutnya.</p>
    </section>
  </div>
</template>
