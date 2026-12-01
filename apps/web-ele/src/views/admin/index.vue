<script lang="ts" setup>
import { nextTick, onMounted, ref } from 'vue';

import {
  ElAlert,
  ElButton,
  ElCard,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElInput,
  ElOption,
  ElSelect,
  ElTable,
  ElTableColumn,
  ElTag,
  vLoading,
} from 'element-plus';

import { apiRequest, ApiError, roleNames, validUser, type User } from '#/api/core/auth';
import { listAudit, updateRole, validAuditEvent, type AuditEvent, type AuditValue } from '#/api/core/admin';
import { createAuditLoader } from '#/api/core/audit-loader';

const users = ref<User[]>([]);
const loading = ref(true);
const loaded = ref(false);
const error = ref('');
const retryButton = ref<{ $el?: unknown }>();
const errorMessage = ref<{ $el?: unknown }>();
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
const auditRetryButton = ref<{ $el?: unknown }>();
const auditErrorMessage = ref<{ $el?: unknown }>();
const auditHeading = ref<HTMLHeadingElement>();
const filterType = ref('');
const filterId = ref('');
const actionNames: Record<AuditEvent['action'], string> = {
  ASSET_UPDATE: 'Perubahan aset',
  USER_ROLE_UPDATE: 'Perubahan peran pengguna',
};

// Elemen Element Plus membungkus tombol/alert, jadi fokus diambil dari $el komponen.
function focus(target?: HTMLHeadingElement | HTMLParagraphElement | { $el?: unknown }) {
  const element = target && '$el' in target ? target.$el : target;
  if (element instanceof HTMLElement) element.focus();
}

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
      focus(usersHeading.value);
    }
  } catch (cause) {
    if (redirectOn401(cause)) return;
    error.value = cause instanceof ApiError && cause.status === 403
      ? 'Anda tidak memiliki akses ke fitur ini.'
      : 'Daftar akun tidak dapat dimuat. Silakan coba lagi.';
    loading.value = false;
    await nextTick();
    if (cause instanceof ApiError && cause.status === 403) focus(errorMessage.value);
    else focus(retryButton.value);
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
    focus(roleErrorMessage.value);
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
    if (cause instanceof ApiError && cause.status === 403) focus(auditErrorMessage.value);
    else focus(auditRetryButton.value);
  } finally {
    auditLoading.value = false;
  }
});

async function applyAuditFilter() {
  await loadAudit();
  await nextTick();
  focus(auditHeading.value);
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
  <div class="grid gap-6">
    <ElCard v-loading="loading" role="region" :aria-busy="loading" aria-labelledby="users-heading">
      <template #header>
        <h2 id="users-heading" ref="usersHeading" tabindex="-1" class="m-0 text-lg font-semibold">Daftar akun</h2>
      </template>
      <p id="admin-status" class="mb-3 text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">
        {{ loading ? 'Memuat daftar akun…' : loaded ? `${users.length} akun ditampilkan.` : '' }}
      </p>
      <ElAlert v-show="error" id="admin-error" ref="errorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ error }}</ElAlert>
      <ElButton v-show="error && !loading" id="retry-button" ref="retryButton" :disabled="loading" class="mb-3" @click="loadUsers(true)">Coba lagi</ElButton>
      <template v-if="loaded">
        <p id="role-status" class="mb-3 text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">{{ roleStatus }}</p>
        <ElAlert v-show="roleError" id="role-error" ref="roleErrorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ roleError }}</ElAlert>
        <ElEmpty v-if="users.length === 0" id="empty-state" description="Belum ada akun untuk ditampilkan." />
        <div v-else id="users-table-region" role="region" tabindex="0" aria-label="Daftar akun, dapat digulir horizontal">
          <div id="users-body">
            <ElTable :data="users" row-key="username" style="width: 100%">
              <ElTableColumn prop="username" label="Username" min-width="130" />
              <ElTableColumn prop="displayName" label="Nama" min-width="150" />
              <ElTableColumn label="Peran" min-width="150">
                <template #default="{ row }">{{ roleNames[row.role] }}</template>
              </ElTableColumn>
              <ElTableColumn label="Unit" min-width="130">
                <template #default="{ row }">{{ row.unitId || 'Tidak ada unit' }}</template>
              </ElTableColumn>
              <ElTableColumn label="Status" min-width="100">
                <template #default="{ row }">
                  <ElTag :type="row.isActive ? 'success' : 'danger'" effect="light" disable-transitions>{{ row.isActive ? 'Aktif' : 'Nonaktif' }}</ElTag>
                </template>
              </ElTableColumn>
              <ElTableColumn label="Ubah peran" min-width="320">
                <template #default="{ row }">
                  <div class="flex items-center gap-2">
                    <label class="visually-hidden" :for="`role-${row.username}`">Peran baru untuk {{ row.username }}</label>
                    <ElSelect :id="`role-${row.username}`" v-model="selectedRoles[row.username]" :disabled="Boolean(savingUsername)" :aria-describedby="roleError ? 'role-error' : undefined" placeholder="Pilih peran" class="w-40">
                      <ElOption v-for="(name, role) in roleNames" :key="role" :label="name" :value="role" />
                    </ElSelect>
                    <ElButton :disabled="Boolean(savingUsername)" @click="saveRole(row)">{{ savingUsername === row.username ? 'Menyimpan…' : 'Simpan peran' }}</ElButton>
                  </div>
                </template>
              </ElTableColumn>
            </ElTable>
          </div>
        </div>
      </template>
    </ElCard>

    <ElCard v-loading="auditLoading" role="region" :aria-busy="auditLoading" aria-labelledby="audit-heading">
      <template #header>
        <h2 id="audit-heading" ref="auditHeading" tabindex="-1" class="m-0 text-lg font-semibold">Audit log</h2>
      </template>
      <ElForm inline class="mb-4" @submit.prevent="applyAuditFilter">
        <ElFormItem label="Jenis entitas">
          <ElSelect id="audit-entity-type" v-model="filterType" :disabled="auditLoading" placeholder="Semua entitas" class="min-w-40">
            <ElOption label="Semua entitas" value="" />
            <ElOption label="Pengguna" value="USER" />
            <ElOption label="Aset" value="ASSET" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem label="ID entitas (opsional)">
          <ElInput id="audit-entity-id" v-model="filterId" :disabled="auditLoading || !filterType" placeholder="ID pengguna atau aset" />
        </ElFormItem>
        <ElFormItem>
          <ElButton native-type="submit" type="primary" :disabled="auditLoading">Terapkan filter</ElButton>
        </ElFormItem>
      </ElForm>
      <p id="audit-status" class="mb-3 text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">
        {{ auditLoading ? 'Memuat audit log…' : auditLoaded ? `${events.length} peristiwa ditampilkan.` : '' }}
      </p>
      <ElAlert v-show="auditError" id="audit-error" ref="auditErrorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ auditError }}</ElAlert>
      <ElButton v-show="auditError && !auditLoading" id="audit-retry-button" ref="auditRetryButton" :disabled="auditLoading" class="mb-3" @click="applyAuditFilter">Coba lagi</ElButton>
      <template v-if="auditLoaded">
        <ElEmpty v-if="events.length === 0" id="audit-empty-state" description="Belum ada peristiwa audit untuk ditampilkan." />
        <div v-else id="audit-table-region" role="region" tabindex="0" aria-label="Audit log, dapat digulir horizontal">
          <ElTable :data="events" row-key="id" style="width: 100%">
            <ElTableColumn label="Waktu" min-width="180">
              <template #default="{ row }">
                <time :datetime="row.createdAt">{{ formatTime(row.createdAt) }}</time>
              </template>
            </ElTableColumn>
            <ElTableColumn label="Pelaku" min-width="180">
              <template #default="{ row }">{{ row.actor.username }} ({{ roleNames[row.actor.role] }})</template>
            </ElTableColumn>
            <ElTableColumn label="Aksi" min-width="170">
              <template #default="{ row }">{{ actionNames[row.action] }}</template>
            </ElTableColumn>
            <ElTableColumn label="Entitas" min-width="170">
              <template #default="{ row }">{{ row.entityType === 'USER' ? 'Pengguna' : 'Aset' }}: {{ row.entityId }}</template>
            </ElTableColumn>
            <ElTableColumn label="Perubahan" min-width="220">
              <template #default="{ row }">
                <dl class="m-0">
                  <div v-for="(change, field) in row.changes" :key="field" class="mb-2 last:mb-0">
                    <dt class="text-xs text-muted-foreground">{{ field }}</dt>
                    <dd class="m-0">{{ formatValue(change.before) }} → {{ formatValue(change.after) }}</dd>
                  </div>
                </dl>
              </template>
            </ElTableColumn>
          </ElTable>
        </div>
      </template>
    </ElCard>
  </div>
</template>
