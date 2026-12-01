<script lang="ts" setup>
import { nextTick, onMounted, ref } from 'vue';

import { apiRequest, ApiError, roleNames, validUser, type User } from '#/api/core/auth';
import { listAudit, updateRole, validAuditEvent, type AuditEvent, type AuditValue } from '#/api/core/admin';
import { createAuditLoader } from '#/api/core/audit-loader';

const users = ref<User[]>([]);
const loading = ref(true);
const loaded = ref(false);
const error = ref('');
const retryButton = ref<HTMLButtonElement>();
const errorMessage = ref<HTMLParagraphElement>();
const usersHeading = ref<HTMLHeadingElement>();
const selectedRoles = ref<Record<string, User['role']>>({});
const savingUsername = ref('');
const roleError = ref('');
const roleErrorMessage = ref<HTMLParagraphElement>();
const roleStatus = ref('');
const events = ref<AuditEvent[]>([]);
const auditLoading = ref(true);
const auditLoaded = ref(false);
const auditError = ref('');
const auditRetryButton = ref<HTMLButtonElement>();
const auditErrorMessage = ref<HTMLParagraphElement>();
const auditHeading = ref<HTMLHeadingElement>();
const filterType = ref('');
const filterId = ref('');
const actionNames: Record<AuditEvent['action'], string> = {
  ASSET_UPDATE: 'Perubahan aset',
  USER_ROLE_UPDATE: 'Perubahan peran pengguna',
};

function redirectOn401(cause: unknown) {
  if (!(cause instanceof ApiError && cause.status === 401)) return false;
  window.location.replace('/login.html');
  return true;
}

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
    selectedRoles.value = Object.fromEntries(body.users.map((user) => [user.username, user.role]));
    loaded.value = true;
    if (focusResults) {
      await nextTick();
      usersHeading.value?.focus();
    }
  } catch (cause) {
    if (redirectOn401(cause)) return;
    error.value = cause instanceof ApiError && cause.status === 403
      ? 'Anda tidak memiliki akses ke fitur ini.'
      : 'Daftar akun tidak dapat dimuat. Silakan coba lagi.';
    loading.value = false;
    await nextTick();
    if (cause instanceof ApiError && cause.status === 403) errorMessage.value?.focus();
    else retryButton.value?.focus();
  } finally {
    loading.value = false;
  }
}

async function saveRole(user: User) {
  if (savingUsername.value) return;
  savingUsername.value = user.username;
  roleError.value = '';
  roleStatus.value = '';
  try {
    const body = await updateRole(user.username, selectedRoles.value[user.username]);
    if (!validUser(body.user) || typeof body.user.isActive !== 'boolean' || body.user.username !== user.username) throw new Error('Invalid updated user');
    users.value = users.value.map((item) => item.username === user.username ? body.user : item);
    selectedRoles.value[user.username] = body.user.role;
    roleStatus.value = `Peran ${user.username} berhasil disimpan.`;
    void loadAudit();
  } catch (cause) {
    if (redirectOn401(cause)) return;
    roleError.value = cause instanceof ApiError
      ? cause.message
      : 'Peran tidak dapat disimpan. Silakan coba lagi.';
    await nextTick();
    roleErrorMessage.value?.focus();
  } finally {
    savingUsername.value = '';
  }
}

const loadAudit = createAuditLoader(async () => {
  const entityType = filterType.value;
  const entityId = filterId.value.trim();
  auditLoading.value = true;
  auditLoaded.value = false;
  auditError.value = '';
  events.value = [];
  try {
    const body = await listAudit(entityType, entityId);
    if (!Array.isArray(body.events) || !body.events.every(validAuditEvent)) throw new Error('Invalid audit list');
    events.value = body.events;
    auditLoaded.value = true;
  } catch (cause) {
    if (redirectOn401(cause)) return;
    auditError.value = cause instanceof ApiError ? cause.message : 'Audit log tidak dapat dimuat. Silakan coba lagi.';
    auditLoading.value = false;
    await nextTick();
    if (cause instanceof ApiError && cause.status === 403) auditErrorMessage.value?.focus();
    else auditRetryButton.value?.focus();
  } finally {
    auditLoading.value = false;
  }
});

async function applyAuditFilter() {
  await loadAudit();
  await nextTick();
  auditHeading.value?.focus();
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function formatValue(value: AuditValue) {
  if (value === null || value === '') return '—';
  return roleNames[value as User['role']] || value;
}

onMounted(() => {
  loadUsers();
  loadAudit();
});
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
      <p id="role-status" class="status" role="status" aria-live="polite" aria-atomic="true">{{ roleStatus }}</p>
      <p v-show="roleError" id="role-error" ref="roleErrorMessage" class="status error-message" role="alert" aria-atomic="true" tabindex="-1">{{ roleError }}</p>
      <p v-if="users.length === 0" id="empty-state" class="empty-state">Belum ada akun untuk ditampilkan.</p>
      <div v-else id="users-table-region" class="table-scroll" tabindex="0" role="region" aria-label="Daftar akun, dapat digulir horizontal">
        <table>
          <caption class="visually-hidden">Daftar akun CampusAsset</caption>
          <thead><tr><th scope="col">Username</th><th scope="col">Nama</th><th scope="col">Peran</th><th scope="col">Unit</th><th scope="col">Status</th><th scope="col">Ubah peran</th></tr></thead>
          <tbody id="users-body">
            <tr v-for="user in users" :key="user.username">
              <td>{{ user.username }}</td><td>{{ user.displayName }}</td><td>{{ roleNames[user.role] }}</td><td>{{ user.unitId || 'Tidak ada unit' }}</td><td><span class="status-badge" :class="{ inactive: !user.isActive }">{{ user.isActive ? 'Aktif' : 'Nonaktif' }}</span></td>
              <td>
                <div class="role-controls">
                  <label class="visually-hidden" :for="`role-${user.username}`">Peran baru untuk {{ user.username }}</label>
                  <select :id="`role-${user.username}`" v-model="selectedRoles[user.username]" :disabled="Boolean(savingUsername)" :aria-describedby="roleError ? 'role-error' : undefined">
                    <option v-for="(name, role) in roleNames" :key="role" :value="role">{{ name }}</option>
                  </select>
                  <button type="button" :disabled="Boolean(savingUsername)" @click="saveRole(user)">{{ savingUsername === user.username ? 'Menyimpan…' : 'Simpan peran' }}</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>

  <section class="panel audit-panel" aria-labelledby="audit-heading" :aria-busy="auditLoading">
    <h2 id="audit-heading" ref="auditHeading" tabindex="-1">Audit log</h2>
    <form class="audit-filter" @submit.prevent="applyAuditFilter">
      <div>
        <label for="audit-entity-type">Jenis entitas</label>
        <select id="audit-entity-type" v-model="filterType" :disabled="auditLoading">
          <option value="">Semua entitas</option><option value="USER">Pengguna</option><option value="ASSET">Aset</option>
        </select>
      </div>
      <div>
        <label for="audit-entity-id">ID entitas (opsional)</label>
        <input id="audit-entity-id" v-model="filterId" type="text" :disabled="auditLoading || !filterType">
      </div>
      <button type="submit" :disabled="auditLoading">Terapkan filter</button>
    </form>
    <p id="audit-status" class="status" role="status" aria-live="polite" aria-atomic="true">
      {{ auditLoading ? 'Memuat audit log…' : auditLoaded ? `${events.length} peristiwa ditampilkan.` : '' }}
    </p>
    <p v-show="auditError" id="audit-error" ref="auditErrorMessage" class="status error-message" role="alert" aria-atomic="true" tabindex="-1">{{ auditError }}</p>
    <button v-show="auditError && !auditLoading" id="audit-retry-button" ref="auditRetryButton" type="button" :disabled="auditLoading" @click="applyAuditFilter">Coba lagi</button>
    <template v-if="auditLoaded">
      <p v-if="events.length === 0" id="audit-empty-state" class="empty-state">Belum ada peristiwa audit untuk ditampilkan.</p>
      <div v-else id="audit-table-region" class="table-scroll" tabindex="0" role="region" aria-label="Audit log, dapat digulir horizontal">
        <table>
          <caption class="visually-hidden">Audit log read-only, terbaru lebih dahulu</caption>
          <thead><tr><th scope="col">Waktu</th><th scope="col">Pelaku</th><th scope="col">Aksi</th><th scope="col">Entitas</th><th scope="col">Perubahan</th></tr></thead>
          <tbody>
            <tr v-for="event in events" :key="event.id">
              <td><time :datetime="event.createdAt">{{ formatTime(event.createdAt) }}</time></td>
              <td>{{ event.actor.username }} ({{ roleNames[event.actor.role] }})</td>
              <td>{{ actionNames[event.action] }}</td>
              <td>{{ event.entityType === 'USER' ? 'Pengguna' : 'Aset' }}: {{ event.entityId }}</td>
              <td><dl class="audit-changes"><div v-for="(change, field) in event.changes" :key="field"><dt>{{ field }}</dt><dd>{{ formatValue(change.before) }} → {{ formatValue(change.after) }}</dd></div></dl></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>
