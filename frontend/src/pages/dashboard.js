'use strict';

const roleNames = {
  STAFF_LAPANGAN: 'Staf Lapangan',
  UNIT_PEMINJAM: 'Unit Peminjam',
  SUPERVISOR_SARPRAS: 'Supervisor Sarpras',
  SUPER_ADMIN: 'Super Admin',
};

const sessionStatus = document.querySelector('#session-status');
const account = document.querySelector('#account');
const logoutButton = document.querySelector('#logout-button');
const retryButton = document.querySelector('#retry-button');

async function loadSession() {
  sessionStatus.hidden = false;
  sessionStatus.textContent = 'Memeriksa sesi…';
  retryButton.hidden = true;
  account.hidden = true;

  try {
    const response = await fetch('/api/auth/session', {
      credentials: 'same-origin',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error('Session check failed');

    const session = await response.json();
    if (session.authenticated === false) {
      window.location.replace('/login.html');
      return;
    }

    const { displayName, role, unitId } = session.user;
    if (session.authenticated !== true || typeof displayName !== 'string'
      || !Object.hasOwn(roleNames, role) || (typeof unitId !== 'string' && unitId !== null)) {
      throw new Error('Invalid session');
    }

    document.querySelector('#greeting').textContent = `Selamat datang, ${displayName}.`;
    document.querySelector('#display-name').textContent = displayName;
    document.querySelector('#role').textContent = roleNames[role];
    document.querySelector('#unit-row').hidden = !unitId;
    document.querySelector('#unit').textContent = unitId || '';
    sessionStatus.textContent = 'Sesi aktif.';
    sessionStatus.hidden = true;
    account.hidden = false;
  } catch {
    sessionStatus.textContent = 'Sesi tidak dapat diperiksa. Silakan coba lagi.';
    retryButton.hidden = false;
    retryButton.focus();
  }
}

logoutButton.addEventListener('click', async () => {
  if (logoutButton.disabled) return;

  logoutButton.disabled = true;
  logoutButton.textContent = 'Keluar…';
  sessionStatus.hidden = false;
  sessionStatus.textContent = 'Mengakhiri sesi…';

  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.loggedOut !== true) throw new Error('Logout failed');
    window.location.replace('/login.html');
  } catch {
    sessionStatus.textContent = 'Logout gagal. Periksa koneksi lalu coba lagi.';
    logoutButton.disabled = false;
    logoutButton.textContent = 'Keluar';
    logoutButton.focus();
  }
});

retryButton.addEventListener('click', loadSession);
loadSession();
