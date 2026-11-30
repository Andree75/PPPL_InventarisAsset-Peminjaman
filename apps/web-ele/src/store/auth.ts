import { computed, ref } from 'vue';

import { defineStore } from 'pinia';

import {
  ApiError,
  loginApi,
  logoutApi,
  sessionApi,
  validUser,
  type User,
} from '#/api/core/auth';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<null | User>(null);
  const loginLoading = ref(false);
  const sessionLoading = ref(false);
  const sessionError = ref('');
  const logoutError = ref('');
  const isAdmin = computed(() => user.value?.role === 'SUPER_ADMIN');

  async function authLogin(credentials: { password: string; username: string }) {
    loginLoading.value = true;
    try {
      const result = await loginApi(credentials);
      if (!validUser(result.user)) throw new Error('Login gagal. Silakan coba lagi.');
      user.value = result.user;
      window.location.assign('/dashboard.html');
    } finally {
      loginLoading.value = false;
    }
  }

  async function fetchSession() {
    sessionLoading.value = true;
    sessionError.value = '';
    try {
      const session = await sessionApi();
      if (session.authenticated === false) {
        user.value = null;
        window.location.replace('/login.html');
        return null;
      }
      if (session.authenticated !== true || !validUser(session.user)) {
        throw new Error('Invalid session');
      }
      user.value = session.user;
      return user.value;
    } catch (error) {
      user.value = null;
      if (error instanceof ApiError && error.status === 401) {
        user.value = null;
        window.location.replace('/login.html');
        return null;
      }
      sessionError.value = 'Sesi tidak dapat diperiksa. Silakan coba lagi.';
      return null;
    } finally {
      sessionLoading.value = false;
    }
  }

  async function logout() {
    loginLoading.value = true;
    logoutError.value = '';
    try {
      const result = await logoutApi();
      if (result.loggedOut !== true) throw new Error('Logout failed');
      user.value = null;
      window.location.replace('/login.html');
    } catch {
      logoutError.value = 'Logout gagal. Periksa koneksi lalu coba lagi.';
    } finally {
      loginLoading.value = false;
    }
  }

  return {
    authLogin,
    fetchSession,
    isAdmin,
    loginLoading,
    logout,
    logoutError,
    sessionError,
    sessionLoading,
    user,
  };
});
