<script lang="ts" setup>
import { computed, nextTick, onMounted, ref } from 'vue';

import {
  ElAlert,
  ElButton,
  ElCard,
  ElForm,
  ElFormItem,
  ElInput,
  ElOption,
  ElSelect,
  vLoading,
} from 'element-plus';

import { ApiError } from '#/api/core/auth';
import {
  canChangeLocation,
  createAsset,
  listReferenceRooms,
  listReferenceUnits,
  listReferenceUsers,
  manualTransitions,
  missingAssetFieldLabels,
  statusNames,
  updateAssetLocation,
  updateAssetStatus,
  validAsset,
  validReferenceRoom,
  validReferenceUnit,
  validReferenceUser,
  type AssetStatus,
  type AssetSummary,
  type ReferenceRoom,
  type ReferenceUnit,
  type ReferenceUser,
} from '#/api/core/assets';

const name = ref('');
const category = ref('');
const roomId = ref('');
const unitId = ref('');
const responsibleUserId = ref('');
const units = ref<ReferenceUnit[]>([]);
const rooms = ref<ReferenceRoom[]>([]);
const users = ref<ReferenceUser[]>([]);
const referencesLoading = ref(true);
const referencesLoaded = ref(false);
const referencesError = ref('');
const referencesRetryButton = ref<{ $el?: unknown }>();
const referencesErrorMessage = ref<{ $el?: unknown }>();
const formHeading = ref<HTMLHeadingElement>();
const submitting = ref(false);
const submitError = ref('');
const submitErrorMessage = ref<{ $el?: unknown }>();
const submitStatus = ref('');
const createdAsset = ref<null | AssetSummary>(null);
const successHeading = ref<HTMLHeadingElement>();
const targetStatus = ref<'' | AssetStatus>('');
const newRoomId = ref('');
const statusSaving = ref(false);
const locationSaving = ref(false);
const mutationError = ref('');
const mutationErrorMessage = ref<{ $el?: unknown }>();
const mutationStatus = ref('');
const mutationStatusMessage = ref<HTMLParagraphElement>();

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

async function loadReferences(focusResults = false) {
  if (referencesLoading.value && referencesLoaded.value) return;
  referencesLoading.value = true;
  referencesLoaded.value = false;
  referencesError.value = '';
  units.value = [];
  rooms.value = [];
  users.value = [];
  try {
    const [unitBody, roomBody, userBody] = await Promise.all([
      listReferenceUnits(),
      listReferenceRooms(),
      listReferenceUsers(),
    ]);
    if (!Array.isArray(unitBody.units) || !unitBody.units.every(validReferenceUnit)) throw new Error('Invalid unit list');
    if (!Array.isArray(roomBody.rooms) || !roomBody.rooms.every(validReferenceRoom)) throw new Error('Invalid room list');
    if (!Array.isArray(userBody.users) || !userBody.users.every(validReferenceUser)) throw new Error('Invalid user list');
    units.value = unitBody.units;
    rooms.value = roomBody.rooms;
    users.value = userBody.users;
    referencesLoaded.value = true;
    if (focusResults) {
      await nextTick();
      focus(formHeading.value);
    }
  } catch (cause) {
    if (redirectOn401(cause)) return;
    referencesError.value = cause instanceof ApiError && cause.status === 403
      ? 'Anda tidak memiliki akses ke fitur ini.'
      : 'Data referensi tidak dapat dimuat. Silakan coba lagi.';
    referencesLoading.value = false;
    await nextTick();
    if (cause instanceof ApiError && cause.status === 403) focus(referencesErrorMessage.value);
    else focus(referencesRetryButton.value);
  } finally {
    referencesLoading.value = false;
  }
}

const referencesEmpty = computed(() =>
  referencesLoaded.value && (units.value.length === 0 || rooms.value.length === 0 || users.value.length === 0),
);

// SPEC-US-04 §5: tombol hanya nonaktif saat referensi belum termuat atau
// sedang menyimpan. Field wajib yang kurang tidak mematikan tombol secara
// diam-diam; percobaan simpan menyebut fieldnya (AC2 issue #17).
const canSubmit = computed(() => referencesLoaded.value && !submitting.value);

async function submitAsset() {
  if (!canSubmit.value) return;
  const data = {
    name: name.value.trim(),
    category: category.value.trim(),
    unitId: unitId.value,
    roomId: roomId.value,
    responsibleUserId: responsibleUserId.value,
  };
  const missing = missingAssetFieldLabels(data);
  if (missing.length > 0) {
    submitStatus.value = '';
    submitError.value = `Field wajib belum diisi: ${missing.join(', ')}.`;
    await nextTick();
    focus(submitErrorMessage.value);
    return;
  }
  submitting.value = true;
  submitError.value = '';
  submitStatus.value = '';
  try {
    const body = await createAsset(data);
    if (!validAsset(body.asset)) throw new Error('Invalid created asset');
    createdAsset.value = body.asset;
    newRoomId.value = body.asset.roomId;
    submitStatus.value = `Aset ${body.asset.assetNumber} berhasil didaftarkan.`;
    await nextTick();
    focus(successHeading.value);
  } catch (cause) {
    if (redirectOn401(cause)) return;
    submitError.value = cause instanceof ApiError
      ? cause.message
      : 'Aset tidak dapat didaftarkan. Silakan coba lagi.';
    await nextTick();
    focus(submitErrorMessage.value);
  } finally {
    submitting.value = false;
  }
}

function roomLabel(roomId: string): string {
  const room = rooms.value.find((item) => item.id === roomId);
  return room ? `${room.code} — ${room.name}` : roomId;
}

const manualTransitionOptions = computed(() =>
  createdAsset.value ? manualTransitions(createdAsset.value.status) : [],
);

const canChangeStatus = computed(() =>
  manualTransitionOptions.value.length > 0
  && targetStatus.value !== ''
  && !statusSaving.value,
);

const canSubmitLocation = computed(() =>
  createdAsset.value !== null
  && canChangeLocation(createdAsset.value.status)
  && newRoomId.value.length > 0
  && !locationSaving.value,
);

async function submitStatusChange() {
  const toStatus = targetStatus.value;
  if (!createdAsset.value || toStatus === '' || statusSaving.value) return;
  statusSaving.value = true;
  mutationError.value = '';
  mutationStatus.value = '';
  try {
    const body = await updateAssetStatus(createdAsset.value.id, toStatus);
    if (!validAsset(body.asset)) throw new Error('Invalid updated asset');
    createdAsset.value = body.asset;
    targetStatus.value = '';
    mutationStatus.value = `Status aset berubah menjadi ${statusNames[body.asset.status]}.`;
    await nextTick();
    focus(mutationStatusMessage.value);
  } catch (cause) {
    if (redirectOn401(cause)) return;
    mutationError.value = cause instanceof ApiError
      ? cause.message
      : 'Status aset tidak dapat diubah. Silakan coba lagi.';
    await nextTick();
    focus(mutationErrorMessage.value);
  } finally {
    statusSaving.value = false;
  }
}

async function submitLocationChange() {
  const roomId = newRoomId.value;
  if (!createdAsset.value || roomId === '' || locationSaving.value) return;
  locationSaving.value = true;
  mutationError.value = '';
  mutationStatus.value = '';
  try {
    const body = await updateAssetLocation(createdAsset.value.id, roomId);
    if (!validAsset(body.asset)) throw new Error('Invalid updated asset');
    createdAsset.value = body.asset;
    newRoomId.value = body.asset.roomId;
    mutationStatus.value = `Lokasi aset berubah menjadi ${roomLabel(body.asset.roomId)}.`;
    await nextTick();
    focus(mutationStatusMessage.value);
  } catch (cause) {
    if (redirectOn401(cause)) return;
    mutationError.value = cause instanceof ApiError
      ? cause.message
      : 'Lokasi aset tidak dapat diubah. Silakan coba lagi.';
    await nextTick();
    focus(mutationErrorMessage.value);
  } finally {
    locationSaving.value = false;
  }
}

async function registerAnother() {
  name.value = '';
  category.value = '';
  roomId.value = '';
  unitId.value = '';
  responsibleUserId.value = '';
  createdAsset.value = null;
  submitStatus.value = '';
  submitError.value = '';
  targetStatus.value = '';
  newRoomId.value = '';
  mutationError.value = '';
  mutationStatus.value = '';
  await nextTick();
  focus(formHeading.value);
}

onMounted(() => {
  loadReferences();
});
</script>

<template>
  <div class="grid gap-6 p-4 lg:p-6">
    <header>
      <h1 class="text-2xl font-semibold">Daftarkan aset</h1>
      <p class="mt-1 text-sm text-muted-foreground">Daftarkan aset baru dengan nomor unik, kategori, lokasi, unit, dan penanggung jawab. Nomor aset dibuat otomatis oleh sistem.</p>
    </header>

    <ElCard v-loading="referencesLoading" class="rounded-xl" role="region" :aria-busy="referencesLoading" aria-labelledby="form-heading">
      <template #header>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="form-heading" ref="formHeading" tabindex="-1" class="m-0 text-lg font-semibold">Form pendaftaran aset</h2>
          <p id="asset-status" class="m-0 text-xs text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">
            {{ referencesLoading ? 'Memuat data referensi…' : referencesLoaded ? 'Data referensi siap' : '' }}
          </p>
        </div>
      </template>
      <ElAlert v-show="referencesError" id="references-error" ref="referencesErrorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ referencesError }}</ElAlert>
      <ElButton v-show="referencesError && !referencesLoading" id="references-retry-button" ref="referencesRetryButton" :disabled="referencesLoading" class="mb-3" @click="loadReferences(true)">Coba lagi</ElButton>
      <template v-if="referencesLoaded">
        <ElAlert v-if="referencesEmpty" type="info" :closable="false" show-icon class="mb-3">Sebagian data referensi masih kosong, sehingga aset belum bisa didaftarkan.</ElAlert>
        <div v-if="createdAsset" id="asset-success">
          <h3 id="asset-success-heading" ref="successHeading" tabindex="-1" class="mt-0 text-lg font-semibold">Aset berhasil didaftarkan</h3>
          <p id="asset-submit-status" class="text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">{{ submitStatus }}</p>
          <dl>
            <div><dt>Nomor aset</dt><dd>{{ createdAsset.assetNumber }}</dd></div>
            <div><dt>Nama aset</dt><dd>{{ createdAsset.name }}</dd></div>
            <div><dt>Kategori</dt><dd>{{ createdAsset.category }}</dd></div>
            <div><dt>Status</dt><dd>{{ statusNames[createdAsset.status] }}</dd></div>
            <div><dt>Lokasi</dt><dd>{{ roomLabel(createdAsset.roomId) }}</dd></div>
          </dl>
          <section aria-labelledby="manage-asset-heading" class="mt-6">
            <h3 id="manage-asset-heading" class="text-lg font-semibold">Ubah status dan lokasi</h3>
            <p id="mutation-status" ref="mutationStatusMessage" tabindex="-1" class="text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">{{ mutationStatus }}</p>
            <p v-if="mutationStatus"><a href="/admin.html">Lihat audit log</a></p>
            <ElAlert v-show="mutationError" id="mutation-error" ref="mutationErrorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ mutationError }}</ElAlert>
            <ElForm label-position="top" @submit.prevent="submitStatusChange">
              <ElFormItem label="Status baru">
                <ElSelect id="asset-new-status" v-model="targetStatus" :disabled="statusSaving" placeholder="Pilih status baru" class="w-full">
                  <ElOption v-for="to in manualTransitionOptions" :key="to" :label="statusNames[to]" :value="to" />
                </ElSelect>
              </ElFormItem>
              <p v-if="manualTransitionOptions.length === 0" class="text-sm text-muted-foreground">Tidak ada transisi manual dari status ini. Status hanya bisa berubah lewat alur peminjaman atau pengembalian.</p>
              <ElFormItem class="mb-0">
                <ElButton id="submit-status-change" native-type="submit" type="primary" :disabled="!canChangeStatus">{{ statusSaving ? 'Menyimpan…' : 'Ubah status' }}</ElButton>
              </ElFormItem>
            </ElForm>
            <ElForm v-if="canChangeLocation(createdAsset.status)" label-position="top" class="mt-4" @submit.prevent="submitLocationChange">
              <ElFormItem label="Lokasi baru">
                <ElSelect id="asset-new-room" v-model="newRoomId" :disabled="locationSaving" placeholder="Pilih ruangan" class="w-full">
                  <ElOption v-for="room in rooms" :key="room.id" :label="`${room.code} — ${room.name}`" :value="room.id" />
                </ElSelect>
              </ElFormItem>
              <ElFormItem class="mb-0">
                <ElButton id="submit-location-change" native-type="submit" type="primary" :disabled="!canSubmitLocation">{{ locationSaving ? 'Menyimpan…' : 'Pindah lokasi' }}</ElButton>
              </ElFormItem>
            </ElForm>
            <p v-else class="mt-4 text-sm text-muted-foreground">Aset hanya bisa pindah lokasi saat tersedia.</p>
          </section>
          <ElButton type="primary" class="mt-4" @click="registerAnother">Daftarkan aset lain</ElButton>
        </div>
        <ElForm v-else label-position="top" @submit.prevent="submitAsset">
          <p id="asset-submit-status" class="mt-0 mb-3 text-sm text-muted-foreground" role="status" aria-live="polite" aria-atomic="true">{{ submitStatus }}</p>
          <ElAlert v-show="submitError" id="asset-error" ref="submitErrorMessage" type="error" :closable="false" show-icon tabindex="-1" class="mb-3">{{ submitError }}</ElAlert>
          <ElFormItem label="Nama aset">
            <ElInput id="asset-name" v-model="name" :disabled="submitting" placeholder="Contoh: Laptop 01" maxlength="128" />
          </ElFormItem>
          <ElFormItem label="Kategori">
            <ElInput id="asset-category" v-model="category" :disabled="submitting" placeholder="Contoh: Elektronik" maxlength="64" />
          </ElFormItem>
          <ElFormItem label="Lokasi">
            <ElSelect id="asset-room" v-model="roomId" :disabled="submitting" placeholder="Pilih ruangan" class="w-full">
              <ElOption v-if="rooms.length === 0" label="Belum ada ruangan" value="" disabled />
              <ElOption v-for="room in rooms" :key="room.id" :label="`${room.code} — ${room.name}`" :value="room.id" />
            </ElSelect>
          </ElFormItem>
          <ElFormItem label="Unit">
            <ElSelect id="asset-unit" v-model="unitId" :disabled="submitting" placeholder="Pilih unit" class="w-full">
              <ElOption v-if="units.length === 0" label="Belum ada unit" value="" disabled />
              <ElOption v-for="unit in units" :key="unit.id" :label="`${unit.code} — ${unit.name}`" :value="unit.id" />
            </ElSelect>
          </ElFormItem>
          <ElFormItem label="Penanggung jawab">
            <ElSelect id="asset-responsible" v-model="responsibleUserId" :disabled="submitting" placeholder="Pilih penanggung jawab" class="w-full">
              <ElOption v-if="users.length === 0" label="Belum ada pengguna" value="" disabled />
              <ElOption v-for="user in users" :key="user.id" :label="`${user.displayName} (${user.username})`" :value="user.id" />
            </ElSelect>
          </ElFormItem>
          <p class="text-sm text-muted-foreground">Nomor aset dibuat otomatis oleh sistem.</p>
          <ElFormItem class="mb-0">
            <ElButton id="submit-asset" native-type="submit" type="primary" :disabled="!canSubmit">{{ submitting ? 'Menyimpan…' : 'Simpan aset' }}</ElButton>
          </ElFormItem>
        </ElForm>
      </template>
    </ElCard>
  </div>
</template>

