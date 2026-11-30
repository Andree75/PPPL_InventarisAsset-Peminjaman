'use strict';

const form = document.querySelector('#login-form');
const button = document.querySelector('#login-button');
const statusMessage = document.querySelector('#form-status');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (button.disabled) return;

  button.disabled = true;
  button.textContent = 'Memeriksa…';
  statusMessage.textContent = 'Memeriksa akun…';

  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        username: form.elements.username.value,
        password: form.elements.password.value,
      }),
    });
    const body = await response.json().catch(() => null);
    const user = body?.user;
    const validUser = user
      && typeof user.username === 'string'
      && typeof user.displayName === 'string'
      && ['STAFF_LAPANGAN', 'UNIT_PEMINJAM', 'SUPERVISOR_SARPRAS', 'SUPER_ADMIN'].includes(user.role)
      && (typeof user.unitId === 'string' || user.unitId === null);

    if (response.ok && validUser) {
      window.location.assign('/dashboard.html');
      return;
    }

    statusMessage.textContent = (!response.ok && body?.error?.message) || 'Login gagal. Silakan coba lagi.';
    button.disabled = false;
    button.textContent = 'Masuk';
    if (body?.error?.code === 'INVALID_CREDENTIALS') {
      form.elements.password.value = '';
      form.elements.password.focus();
    } else {
      statusMessage.focus();
    }
  } catch {
    statusMessage.textContent = 'Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.';
    button.disabled = false;
    button.textContent = 'Masuk';
    statusMessage.focus();
  }
});
