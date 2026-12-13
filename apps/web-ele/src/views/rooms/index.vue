<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';

import {
  ElAlert,
  ElButton,
  ElCard,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElInput,
  ElInputNumber,
  ElOption,
  ElSelect,
  ElTable,
  ElTableColumn,
  ElTag,
  vLoading,
} from 'element-plus';

import { ApiError } from '#/api/core/auth';
import { listReferenceUsers, validReferenceUser, type ReferenceUser } from '#/api/core/assets';
import {
  canManageRooms,
  createRoom,
  listRooms,
  missingRoomFieldLabels,
  setRoomActive,
  updateRoom,
  validRoom,
  type RoomActiveFilter,
  type RoomSummary,
} from '#/api/core/rooms';
import { useAuthStore } from '#/store/auth';

const authStore = useAuthStore();

// SPEC-US-06 §3C: daftar/cari untuk semua peran login; kontrol tulis hanya
// Supervisor Sarpras + Staf Lapangan. Server tetap menegakkan (403).
const canManage = computed(() => canManageRooms(authStore.user?.role));

const rooms = ref<RoomSummary[]>([]);
const users = ref<ReferenceUser[]>([]);
const loading = ref(true);
const loaded = ref(false);
const loadError = ref('');
const retryButton = ref<{ $el?: unknown }>();
const loadErrorMessage = ref<{ $el?: unknown }>();
const listHeading = ref<HTMLHeadingElement>();

const searchQuery = ref('');
const activeFilter = ref<RoomActiveFilter>('all');

const editingRoom = ref<null | RoomSummary>(null);
const name = ref('');
const location = ref('');
const capacity = ref<null | number>(null);
const responsibleUserId = ref('');
const usersLoading = ref(false);
const usersLoaded = ref(false);
const usersError = ref('');
const formHeading = ref<HTMLHeadingElement>();
const submitting = ref(false);
const submitError = ref('');
const submitErrorMessage = ref<{ $el?: unknown }>();
const mutationStatus = ref('');
const mutationStatusMessage = ref<HTMLParagraphElement>();
const mutationError = ref('');
const mutationErrorMessage = ref<{ $el?: unknown }>();
const confirmRoom = ref<null | RoomSummary>(null);
const togglingId = ref('');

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

async function loadRooms(focusResults = false) {
  loading.value = true;
  loaded.value = false;
  loadError.value = '';
  try {
    const body = await listRooms({ q: searchQuery.value.trim(), isActive: activeFilter.value });
    if (!Array.isArray(body.rooms) || !body.rooms.every(validRoom)) throw new Error('Invalid room list');
    rooms.value = body.rooms;
    loaded.value = true;
    if (focusResults) {
      await nextTick();
      focus(listHeading.value);
    }
  } catch (cause) {
    if (redirectOn401(cause)) return;
    rooms.value = [];
    loadError.value = cause instanceof ApiError
      ? cause.message
      : 'Daftar ruangan tidak dapat dimuat. Silakan coba lagi.';
    loading.value = false;
    await nextTick();
    focus(retryButton.value);
  } finally {
    loading.value = false;
  }
}

// Dropdown penanggung jawab hanya untuk peran tulis (endpoint referensi
// US-04 menjawab 403 untuk peran baca-saja); kolom penanggung jawab
// menampilkan nama bila dikenal, selain itu id-nya.
async function loadUsers() {
  if (!canManage.value || usersLoading.value || usersLoaded.value) return;
  usersLoading.value = true;
  usersError.value = '';
  try {
    const body = await listReferenceUsers();
    if (!Array.isArray(body.users) || !body.users.every(validReferenceUser)) throw new Error('Invalid user list');
    users.value = body.users;
    usersLoaded.value = true;
  } catch (cause) {
    if (redirectOn401(cause)) return;
    usersError.value = cause instanceof ApiError
      ? cause.message
      : 'Daftar penanggung jawab tidak dapat dimuat. Silakan coba lagi.';
  } finally {
    usersLoading.value = false;
  }
}

function responsibleLabel(room: RoomSummary): string {
  const user = users.value.find((item) => item.id === room.responsibleUserId);
  return user ? `${user.displayName} (${user.username})` : room.responsibleUserId;
}

// Tombol hanya nonaktif saat daftar penanggung jawab belum termuat atau
// sedang menyimpan. Field wajib yang kurang tidak mematikan tombol
// secara diam-diam; percobaan simpan menyebut fieldnya, sama seperti
// pesan server (pola AC2 US-04).
const canSubmit = computed(() =>
  canManage.value && usersLoaded.value && !submitting.value,
);

function resetForm() {
  editingRoom.value = null;
  name.value = '';
  location.value = '';
  capacity.value = null;
  responsibleUserId.value = '';
  submitError.value = '';
}

async function startEdit(room: RoomSummary) {
  editingRoom.value = room;
  name.value = room.name;
  location.value = room.location;
  capacity.value = room.capacity;
  responsibleUserId.value = room.responsibleUserId;
  submitError.value = '';
  mutationStatus.value = '';
  mutationError.value = '';
  await nextTick();
  focus(formHeading.value);
}

async function cancelEdit() {
  resetForm();
  await nextTick();
  focus(formHeading.value);
}

async function submitRoom() {
  if (!canSubmit.value) return;
  const missing = missingRoomFieldLabels({
    name: name.value,
    location: location.value,
    capacity: capacity.value,
    responsibleUserId: responsibleUserId.value,
  });
  if (missing.length > 0) {
    mutationStatus.value = '';
    mutationError.value = '';
    submitError.value = `Field wajib belum diisi: ${missing.join(', ')}.`;
    await nextTick();
    focus(submitErrorMessage.value);
    return;
  }
  if (capacity.value === null) return;
  submitting.value = true;
  submitError.value = '';
  mutationStatus.value = '';
  mutationError.value = '';
  const data = {
    name: name.value.trim(),
    location: location.value.trim(),
    capacity: capacity.value,
    responsibleUserId: responsibleUserId.value,
  };
  try {
    const body = editingRoom.value
      ? await updateRoom(editingRoom.value.id, data)
      : await createRoom(data);
    if (!validRoom(body.room)) throw new Error('Invalid saved room');
    const wasEditing = editingRoom.value !== null;
    resetForm();
    mutationStatus.value = wasEditing
      ? `Ruangan ${body.room.code} — ${body.room.name} berhasil diubah.`
      : `Ruangan ${body.room.code} — ${body.room.name} berhasil ditambahkan.`;
    await loadRooms();
    await nextTick();
    focus(mutationStatusMessage.value);
  } catch (cause) {
    if (redirectOn401(cause)) return;
    submitError.value = cause instanceof ApiError
      ? cause.message
      : 'Ruangan tidak dapat disimpan. Silakan coba lagi.';
    await nextTick();
    focus(submitErrorMessage.value);
  } finally {
    submitting.value = false;
  }
}

async function toggleActive(room: RoomSummary) {
  if (togglingId.value) return;
  togglingId.value = room.id;
  mutationStatus.value = '';
  mutationError.value = '';
  try {
    const body = await setRoomActive(room.id, !room.isActive);
    if (!validRoom(body.room)) throw new Error('Invalid saved room');
    confirmRoom.value = null;
    if (editingRoom.value?.id === body.room.id) resetForm();
    mutationStatus.value = body.room.isActive
      ? `Ruangan ${body.room.code} — ${body.room.name} diaktifkan kembali.`
      : `Ruangan ${body.room.code} — ${body.room.name} dinonaktifkan.`;
    await loadRooms();
    await nextTick();
    focus(mutationStatusMessage.value);
  } catch (cause) {
    if (redirectOn401(cause)) return;
    mutationError.value = cause instanceof ApiError
      ? cause.message
      : 'Status ruangan tidak dapat diubah. Silakan coba lagi.';
    await nextTick();
    focus(mutationErrorMessage.value);
  } finally {
    togglingId.value = '';
  }
}

onMounted(() => {
  loadRooms();
  loadUsers();
});
watch(canManage, (value) => {
  if (value) loadUsers();
});
</script>

<template>
  <div class="grid gap-6 p-4 lg:p-6">
    <header>
      <h1 class="text-2xl font-semibold">Master ruangan</h1>
      <p class="mt-1 text-sm text-muted-foreground">Lihat ruangan yang bisa dipinjam beserta lokasi, kapasitas, dan penanggung jawabnya. Kode ruangan dibuat otomatis oleh sistem.</p>
    </header>

    <p id="room-mutation-status" ref="mutationStatusMessage" tabindex="-1" class="m-0 text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">{{ mutationStatus }}</p>
    <p v-if="mutationStatus" class="m-0"><a href="/admin.html">Lihat audit log</a></p>
    <ElAlert v-show="mutationError" id="room-mutation-error" ref="mutationErrorMessage" type="error" :closable="false" show-icon tabindex="-1">{{ mutationError }}</ElAlert>

    <ElCard v-if="canManage" class="rounded-xl" role="region" aria-labelledby="room-form-heading">
      <template #header>
        <h2 id="room-form-heading" ref="formHeading" tabindex="-1" class="m-0 text-lg font-semibold">{{ editingRoom ? `Ubah ruangan ${editingRoom.code}` : 'Tambah ruangan' }}</h2>
      </template>
      <ElAlert v-show="usersError" type="error" :closable="false" show-icon class="mb-3">{{ usersError }}</ElAlert>
      <ElButton v-show="usersError && !usersLoading" :disabled="usersLoading" class="mb-3" @click="loadUsers">Coba lagi</ElButton>
      <ElAlert v-show="submitError" id="room-error" ref="submitErrorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ submitError }}</ElAlert>
      <ElForm label-position="top" @submit.prevent="submitRoom">
        <ElFormItem label="Nama ruangan">
          <ElInput id="room-name" v-model="name" :disabled="submitting" placeholder="Contoh: Ruang Lab 3" maxlength="128" />
        </ElFormItem>
        <ElFormItem label="Lokasi">
          <ElInput id="room-location" v-model="location" :disabled="submitting" placeholder="Contoh: Gedung A" maxlength="128" />
        </ElFormItem>
        <ElFormItem label="Kapasitas">
          <ElInputNumber id="room-capacity" v-model="capacity" :disabled="submitting" :min="1" :step="1" step-strictly placeholder="Contoh: 30" class="w-full" />
        </ElFormItem>
        <ElFormItem label="Penanggung jawab">
          <ElSelect id="room-responsible" v-model="responsibleUserId" :disabled="submitting || usersLoading" placeholder="Pilih penanggung jawab" class="w-full">
            <ElOption v-if="users.length === 0" label="Belum ada pengguna" value="" disabled />
            <ElOption v-for="user in users" :key="user.id" :label="`${user.displayName} (${user.username})`" :value="user.id" />
          </ElSelect>
        </ElFormItem>
        <p class="text-sm text-muted-foreground">Kode ruangan dibuat otomatis oleh sistem. Ruangan yang dinonaktifkan tidak bisa dipilih untuk pendaftaran aset baru.</p>
        <ElFormItem class="mb-0">
          <div class="flex flex-wrap gap-2">
            <ElButton id="submit-room" native-type="submit" type="primary" :disabled="!canSubmit">{{ submitting ? 'Menyimpan…' : editingRoom ? 'Simpan perubahan' : 'Simpan ruangan' }}</ElButton>
            <ElButton v-if="editingRoom" :disabled="submitting" @click="cancelEdit">Batal ubah</ElButton>
          </div>
        </ElFormItem>
      </ElForm>
    </ElCard>

    <ElCard v-loading="loading" class="rounded-xl" role="region" :aria-busy="loading" aria-labelledby="room-list-heading">
      <template #header>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="room-list-heading" ref="listHeading" tabindex="-1" class="m-0 text-lg font-semibold">Daftar ruangan</h2>
          <p id="room-list-status" class="m-0 text-xs text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">
            {{ loading ? 'Memuat daftar ruangan…' : loaded ? `${rooms.length} ruangan` : '' }}
          </p>
        </div>
      </template>
      <ElForm label-position="top" class="mb-4 flex flex-wrap items-end gap-3" @submit.prevent="loadRooms(true)">
        <ElFormItem label="Cari nama, lokasi, atau kode" class="mb-0">
          <ElInput id="room-search" v-model="searchQuery" :disabled="loading" placeholder="Contoh: aula" clearable />
        </ElFormItem>
        <ElFormItem label="Status" class="mb-0">
          <ElSelect id="room-active-filter" v-model="activeFilter" :disabled="loading" class="min-w-40">
            <ElOption label="Semua" value="all" />
            <ElOption label="Aktif" value="1" />
            <ElOption label="Nonaktif" value="0" />
          </ElSelect>
        </ElFormItem>
        <ElFormItem class="mb-0">
          <ElButton native-type="submit" type="primary" :disabled="loading">Cari</ElButton>
        </ElFormItem>
      </ElForm>
      <ElAlert v-show="loadError" id="room-list-error" ref="loadErrorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ loadError }}</ElAlert>
      <ElButton v-show="loadError && !loading" id="room-list-retry-button" ref="retryButton" :disabled="loading" class="mb-3" @click="loadRooms(true)">Coba lagi</ElButton>
      <template v-if="loaded">
        <ElEmpty v-if="rooms.length === 0" id="room-empty-state" :image-size="96" description="Belum ada ruangan yang cocok untuk ditampilkan." />
        <div v-else id="room-table-region" role="region" aria-label="Daftar ruangan">
          <ElTable :data="rooms" row-key="id" scrollbar-always-on stripe style="width: 100%">
            <ElTableColumn prop="code" label="Kode" min-width="90" />
            <ElTableColumn prop="name" label="Nama ruangan" min-width="180" />
            <ElTableColumn prop="location" label="Lokasi" min-width="160" />
            <ElTableColumn prop="capacity" label="Kapasitas" min-width="110" />
            <ElTableColumn label="Penanggung jawab" min-width="200">
              <template #default="{ row }">{{ responsibleLabel(row) }}</template>
            </ElTableColumn>
            <ElTableColumn label="Status" min-width="120">
              <template #default="{ row }">
                <ElTag :type="row.isActive ? 'success' : 'info'" effect="light" disable-transitions>{{ row.isActive ? 'Aktif' : 'Nonaktif' }}</ElTag>
              </template>
            </ElTableColumn>
            <ElTableColumn v-if="canManage" label="Aksi" min-width="260">
              <template #default="{ row }">
                <div v-if="confirmRoom?.id === row.id" class="flex flex-wrap items-center gap-2">
                  <span class="text-sm">{{ row.isActive ? 'Nonaktifkan ruangan ini?' : 'Aktifkan kembali ruangan ini?' }}</span>
                  <ElButton size="small" type="primary" :disabled="togglingId === row.id" @click="toggleActive(row)">{{ togglingId === row.id ? 'Menyimpan…' : row.isActive ? 'Ya, nonaktifkan' : 'Ya, aktifkan' }}</ElButton>
                  <ElButton size="small" :disabled="togglingId === row.id" @click="confirmRoom = null">Batal</ElButton>
                </div>
                <div v-else class="flex flex-wrap gap-2">
                  <ElButton size="small" :disabled="Boolean(togglingId)" @click="startEdit(row)">Ubah</ElButton>
                  <ElButton size="small" :disabled="Boolean(togglingId)" @click="confirmRoom = row">{{ row.isActive ? 'Nonaktifkan' : 'Aktifkan kembali' }}</ElButton>
                </div>
              </template>
            </ElTableColumn>
          </ElTable>
        </div>
      </template>
    </ElCard>
  </div>
</template>
