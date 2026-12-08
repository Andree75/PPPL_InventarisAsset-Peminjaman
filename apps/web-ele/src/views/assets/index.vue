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
  createAsset,
  listReferenceRooms,
  listReferenceUnits,
  listReferenceUsers,
  validAsset,
  validReferenceRoom,
  validReferenceUnit,
  validReferenceUser,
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

// Elemen Element Plus membungkus tombol/alert, jadi fokus diambil dari $el komponen.
function focus(target?: HTMLHeadingElement | { $el?: unknown }) {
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

const canSubmit = computed(() =>
  referencesLoaded.value
  && !submitting.value
  && name.value.trim().length > 0
  && category.value.trim().length > 0
  && roomId.value.length > 0
  && unitId.value.length > 0
  && responsibleUserId.value.length > 0,
);

async function submitAsset() {
  if (!canSubmit.value) return;
  submitting.value = true;
  submitError.value = '';
  submitStatus.value = '';
  try {
    const body = await createAsset({
      name: name.value.trim(),
      category: category.value.trim(),
      unitId: unitId.value,
      roomId: roomId.value,
      responsibleUserId: responsibleUserId.value,
    });
    if (!validAsset(body.asset)) throw new Error('Invalid created asset');
    createdAsset.value = body.asset;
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

async function registerAnother() {
  name.value = '';
  category.value = '';
  roomId.value = '';
  unitId.value = '';
  responsibleUserId.value = '';
  createdAsset.value = null;
  submitStatus.value = '';
  submitError.value = '';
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
            <div><dt>Status</dt><dd>Tersedia</dd></div>
          </dl>
          <ElButton type="primary" @click="registerAnother">Daftarkan aset lain</ElButton>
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
