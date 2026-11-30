import { randomBytes, scryptSync } from 'node:crypto';

const PASSWORD = 'CampusAsset!2026';
const STAMP = '2026-11-01T00:00:00.000Z';

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`;
}

const units = [
  ['unit-sarpras', 'SARPRAS', 'Unit Dummy Sarpras'],
  ['unit-fti', 'FTI', 'Unit Dummy FTI'],
  ['unit-feb', 'FEB', 'Unit Dummy FEB'],
  ['unit-umum', 'UMUM', 'Unit Dummy Umum'],
].map(([id, code, name]) => [id, code, name, STAMP, STAMP]);

const users = [
  ['user-staff', 'staff.dummy', 'Akun Dummy Staff', 'staff.dummy@campusasset.example', 'STAFF_LAPANGAN', 'unit-sarpras'],
  ['user-peminjam', 'peminjam.dummy', 'Akun Dummy Peminjam', 'peminjam.dummy@campusasset.example', 'UNIT_PEMINJAM', 'unit-fti'],
  ['user-supervisor', 'supervisor.dummy', 'Akun Dummy Supervisor', 'supervisor.dummy@campusasset.example', 'SUPERVISOR_SARPRAS', 'unit-sarpras'],
  ['user-admin', 'admin.dummy', 'Akun Dummy Admin', 'admin.dummy@campusasset.example', 'SUPER_ADMIN', null],
];

const rooms = [
  ['room-lab-1', 'R-01', 'Ruang Dummy Lab 1', 'Gedung Dummy A', 30, 'user-staff'],
  ['room-lab-2', 'R-02', 'Ruang Dummy Lab 2', 'Gedung Dummy A', 24, 'user-staff'],
  ['room-aula', 'R-03', 'Ruang Dummy Aula', 'Gedung Dummy B', 100, 'user-supervisor'],
].map(([id, code, name, location, capacity, responsible]) => [id, code, name, location, capacity, responsible, 1, STAMP, STAMP]);

const assets = [
  ['asset-laptop-01', 'AST-DUMMY-001', 'Laptop Dummy 01', 'Elektronik', 'unit-sarpras', 'room-lab-1', 'user-staff', 'TERSEDIA'],
  ['asset-laptop-02', 'AST-DUMMY-002', 'Laptop Dummy 02', 'Elektronik', 'unit-sarpras', 'room-lab-1', 'user-staff', 'TERSEDIA'],
  ['asset-proyektor-01', 'AST-DUMMY-003', 'Proyektor Dummy 01', 'Elektronik', 'unit-sarpras', 'room-lab-2', 'user-staff', 'TERSEDIA'],
  ['asset-kamera-01', 'AST-DUMMY-004', 'Kamera Dummy 01', 'Elektronik', 'unit-umum', 'room-lab-2', 'user-supervisor', 'TERSEDIA'],
  ['asset-meja-01', 'AST-DUMMY-005', 'Meja Dummy 01', 'Furnitur', 'unit-fti', 'room-aula', 'user-supervisor', 'TERSEDIA'],
  ['asset-proyektor-02', 'AST-DUMMY-006', 'Proyektor Dummy 02', 'Elektronik', 'unit-feb', null, 'user-staff', 'PERBAIKAN'],
].map(([id, number, name, category, unit, room, responsible, status]) => [
  id, number, name, category, unit, room, responsible, status, STAMP, STAMP,
]);

const loans = [
  [
    'loan-dummy-pending', 'user-peminjam', 'unit-fti', null, 'Peminjaman dummy menunggu persetujuan',
    '2026-11-10T02:00:00.000Z', '2026-11-12T02:00:00.000Z', 'MENUNGGU',
    null, null, null, null, null, null, 0, STAMP, STAMP,
  ],
  [
    'loan-dummy-returned', 'user-peminjam', 'unit-fti', 'user-supervisor', 'Peminjaman dummy yang sudah selesai',
    '2026-10-01T02:00:00.000Z', '2026-10-03T02:00:00.000Z', 'DIKEMBALIKAN',
    null, '2026-10-01T03:00:00.000Z', 'user-staff', '2026-10-03T02:00:00.000Z', 'user-staff', 'Baik (dummy)', 0, STAMP, STAMP,
  ],
];

const loanItems = [
  ['loan-dummy-pending', 'asset-proyektor-01'],
  ['loan-dummy-returned', 'asset-laptop-01'],
  ['loan-dummy-returned', 'asset-kamera-01'],
];

// INSERT OR IGNORE: re-running seed never duplicates or overwrites local edits.
export function seed(db, { nodeEnv = 'development' } = {}) {
  if (nodeEnv === 'production') throw new Error('Seed is disabled when NODE_ENV=production');

  const passwordHash = hashPassword(PASSWORD);
  const insert = (sql, rows) => {
    const statement = db.prepare(sql);
    for (const row of rows) statement.run(...row);
  };

  db.exec('BEGIN');
  try {
    insert('INSERT OR IGNORE INTO units (id, code, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', units);
    insert(
      `INSERT OR IGNORE INTO users
        (id, username, display_name, email, password_hash, role, unit_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      users.map(([id, username, displayName, email, role, unitId]) => [id, username, displayName, email, passwordHash, role, unitId, STAMP, STAMP]),
    );
    insert(
      `INSERT OR IGNORE INTO rooms
        (id, code, name, location, capacity, responsible_user_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      rooms,
    );
    insert(
      `INSERT OR IGNORE INTO assets
        (id, asset_number, name, category, unit_id, room_id, responsible_user_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      assets,
    );
    insert(
      `INSERT OR IGNORE INTO loans
        (id, requester_user_id, unit_id, approver_user_id, purpose, start_at, end_at, status,
         rejection_reason, handed_over_at, handed_over_by_user_id, returned_at, returned_by_user_id,
         return_condition, is_late, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      loans,
    );
    insert('INSERT OR IGNORE INTO loan_items (loan_id, asset_id) VALUES (?, ?)', loanItems);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

if (import.meta.main) {
  const { loadConfig } = await import('../config.js');
  const { openDatabase } = await import('./index.js');
  const { migrate } = await import('./migrate.js');
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  migrate(db);
  seed(db, { nodeEnv: config.nodeEnv });
  db.close();
  console.log(`Seed applied: ${config.dbPath}`);
}