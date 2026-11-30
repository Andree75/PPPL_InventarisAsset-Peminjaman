<script lang="ts" setup>
import { nextTick, onMounted, ref } from 'vue';

import { apiRequest, ApiError, roleNames, validUser, type User } from '#/api/core/auth';

const users = ref<User[]>([]);
const loading = ref(true);
const loaded = ref(false);
const error = ref('');
const retryButton = ref<HTMLButtonElement>();
const errorMessage = ref<HTMLParagraphElement>();
const usersHeading = ref<HTMLHeadingElement>();

async function loadUsers(focusResults = false) {
  if (loading.value && loaded.value) return;
  loading.value = true;
  loaded.value = false;
  error.value = '';
  users.value = [];
  try {
    const body = await apiRequest<{ users: User[] }>('/admin/users');
    if (!Array.isArray(body.users) || !body.users.every((user) => validUser(user) && typeof user.isActive === 'boolean')) throw new Error('Invalid user list');
    users.value = body.users;
    loaded.value = true;
    if (focusResults) {
      await nextTick();
      usersHeading.value?.focus();
    }
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) {
      window.location.replace('/login.html');
      return;
    }
    error.value = cause instanceof ApiError && cause.status === 403
      ? 'Anda tidak memiliki akses ke fitur ini.'
      : 'Daftar akun tidak dapat dimuat. Silakan coba lagi.';
    await nextTick();
    if (cause instanceof ApiError && cause.status === 403) errorMessage.value?.focus();
    else retryButton.value?.focus();
  } finally {
    loading.value = false;
  }
}

onMounted(() => loadUsers());
</script>

<template>
  <section class="panel" aria-labelledby="users-heading" :aria-busy="loading">
    <h2 id="users-heading" ref="usersHeading" tabindex="-1">Daftar akun</h2>
    <p id="admin-status" class="status" role="status" aria-live="polite" aria-atomic="true">
      {{ loading ? 'Memuat daftar akun…' : loaded ? `${users.length} akun ditampilkan.` : '' }}
    </p>
    <p v-show="error" id="admin-error" ref="errorMessage" class="status error-message" role="alert" aria-atomic="true" tabindex="-1">{{ error }}</p>
    <button v-show="error && !loading" id="retry-button" ref="retryButton" type="button" :disabled="loading" @click="loadUsers(true)">Coba lagi</button>
    <template v-if="loaded">
      <p v-if="users.length === 0" id="empty-state" class="empty-state">Belum ada akun untuk ditampilkan.</p>
      <div v-else id="users-table-region" class="table-scroll" tabindex="0" role="region" aria-label="Daftar akun, dapat digulir horizontal">
        <table>
          <caption class="visually-hidden">Daftar akun CampusAsset</caption>
          <thead><tr><th scope="col">Username</th><th scope="col">Nama</th><th scope="col">Peran</th><th scope="col">Unit</th><th scope="col">Status</th></tr></thead>
          <tbody id="users-body">
            <tr v-for="user in users" :key="user.username">
              <td>{{ user.username }}</td><td>{{ user.displayName }}</td><td>{{ roleNames[user.role] }}</td><td>{{ user.unitId || 'Tidak ada unit' }}</td><td><span class="status-badge" :class="{ inactive: !user.isActive }">{{ user.isActive ? 'Aktif' : 'Nonaktif' }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>
