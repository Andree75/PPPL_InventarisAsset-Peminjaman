'use strict';

const roleNames = {
  STAFF_LAPANGAN: 'Staf Lapangan',
  UNIT_PEMINJAM: 'Unit Peminjam',
  SUPERVISOR_SARPRAS: 'Supervisor Sarpras',
  SUPER_ADMIN: 'Super Admin',
};

const statusMessage = document.querySelector('#admin-status');
const errorMessage = document.querySelector('#admin-error');
const retryButton = document.querySelector('#retry-button');
const usersPanel = document.querySelector('#users-panel');
const usersBody = document.querySelector('#users-body');
const logoutButton = document.querySelector('#logout-button');
const logoutError = document.querySelector('#logout-error');

function validUsers(body) {
  return Array.isArray(body?.users) && body.users.every((user) =>
    typeof user.username === 'string'
    && typeof user.displayName === 'string'
    && Object.hasOwn(roleNames, user.role)
    && (typeof user.unitId === 'string' || user.unitId === null)
    && typeof user.isActive === 'boolean');
}

function renderUsers(users) {
  const rows = document.createDocumentFragment();
  for (const user of users) {
    const row = document.createElement('tr');
    const values = [
      user.username,
      user.displayName,
      roleNames[user.role],
      user.unitId || 'Tidak ada unit',
      user.isActive ? 'Aktif' : 'Nonaktif',
    ];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    rows.append(row);
  }
  usersBody.replaceChildren(rows);
  document.querySelector('#empty-state').hidden = users.length !== 0;
  document.querySelector('#users-table-region').hidden = users.length === 0;
  usersPanel.hidden = false;
}

async function loadUsers(focusResults = false) {
  if (retryButton.disabled) return;

  retryButton.disabled = true;
  retryButton.hidden = true;
  usersPanel.hidden = true;
  usersPanel.setAttribute('aria-busy', 'true');
  usersBody.replaceChildren();
  errorMessage.textContent = '';
  statusMessage.textContent = 'Memuat daftar akun…';

  try {
    const response = await fetch('/api/admin/users', {
      credentials: 'same-origin',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    if (response.status === 401) {
      window.location.replace('/login.html');
      return;
    }
    if (response.status === 403) {
      statusMessage.textContent = '';
      errorMessage.textContent = 'Anda tidak memiliki akses ke fitur ini.';
      errorMessage.focus();
      return;
    }
    if (!response.ok) throw new Error('User list failed');

    const body = await response.json();
    if (!validUsers(body)) throw new Error('Invalid user list');
    renderUsers(body.users);
    statusMessage.textContent = body.users.length
      ? `${body.users.length} akun ditampilkan.`
      : 'Daftar akun kosong.';
    if (focusResults) document.querySelector('#users-heading').focus();
  } catch {
    statusMessage.textContent = '';
    errorMessage.textContent = 'Daftar akun tidak dapat dimuat. Silakan coba lagi.';
    retryButton.disabled = false;
    retryButton.hidden = false;
    retryButton.focus();
  } finally {
    usersPanel.setAttribute('aria-busy', 'false');
  }
}

logoutButton.addEventListener('click', async () => {
  if (logoutButton.disabled) return;

  logoutButton.disabled = true;
  logoutButton.textContent = 'Keluar…';
  logoutError.textContent = '';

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
    logoutError.textContent = 'Logout gagal. Periksa koneksi lalu coba lagi.';
    logoutButton.disabled = false;
    logoutButton.textContent = 'Keluar';
    logoutButton.focus();
  }
});

retryButton.addEventListener('click', () => loadUsers(true));
loadUsers();
