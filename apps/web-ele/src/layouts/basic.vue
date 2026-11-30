<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import { BasicLayout, UserDropdown } from '@vben/layouts';
import { useAccessStore } from '@vben/stores';

import { roleNames } from '#/api/core/auth';
import { useAuthStore } from '#/store/auth';

const authStore = useAuthStore();
const router = useRouter();
const accessStore = useAccessStore();
const description = computed(() => authStore.user ? roleNames[authStore.user.role] : '');
const menus = computed(() => [
  { name: 'Dashboard', path: '/dashboard.html' },
  ...(authStore.isAdmin ? [{ name: 'Kelola akun', path: '/admin.html' }] : []),
]);
const retryButton = ref<HTMLButtonElement>();
const logoutButton = ref<HTMLButtonElement>();

onMounted(async () => {
  await authStore.fetchSession();
  accessStore.setAccessMenus(menus.value);
});
watch(menus, (items) => accessStore.setAccessMenus(items));

async function logout() {
  await authStore.logout();
  if (authStore.logoutError) {
    await nextTick();
    logoutButton.value?.focus();
  }
}
</script>

<template>
  <a class="skip-link" href="#main-content">Lewati ke konten utama</a>
  <BasicLayout>
    <template #user-dropdown>
      <UserDropdown :menus="[]" :text="authStore.user?.displayName" :description :enable-shortcut-key="false" @logout="logout" />
    </template>
  </BasicLayout>
  <p id="session-status" class="status shell-status" role="status" aria-live="polite" aria-atomic="true">
    {{ authStore.sessionLoading ? 'Memeriksa sesi…' : authStore.loginLoading ? 'Mengakhiri sesi…' : authStore.sessionError }}
  </p>
  <button v-if="authStore.sessionError" id="session-retry-button" ref="retryButton" class="shell-retry" type="button" :disabled="authStore.sessionLoading" @click="router.go(0)">Coba lagi</button>
  <button v-if="authStore.user" id="logout-button" class="direct-logout" type="button" :disabled="authStore.loginLoading" @click="logout">{{ authStore.loginLoading ? 'Keluar…' : 'Keluar' }}</button>
  <p v-if="authStore.logoutError" id="logout-error" class="status error-message shell-status" role="alert">{{ authStore.logoutError }}</p>
</template>
