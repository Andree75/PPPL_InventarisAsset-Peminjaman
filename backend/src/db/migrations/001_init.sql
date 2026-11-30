CREATE TABLE units (
  id         TEXT PRIMARY KEY NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE users (
  id            TEXT PRIMARY KEY NOT NULL,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE CHECK (email LIKE '%.example'),
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('STAFF_LAPANGAN', 'UNIT_PEMINJAM', 'SUPERVISOR_SARPRAS', 'SUPER_ADMIN')),
  unit_id       TEXT REFERENCES units (id) ON DELETE RESTRICT,
  is_active     INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE INDEX idx_users_unit_id ON users (unit_id);

CREATE TABLE rooms (
  id                  TEXT PRIMARY KEY NOT NULL,
  code                TEXT NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  location            TEXT NOT NULL,
  capacity            INTEGER NOT NULL CHECK (capacity > 0),
  responsible_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  is_active           INTEGER NOT NULL CHECK (is_active IN (0, 1)),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE INDEX idx_rooms_responsible_user_id ON rooms (responsible_user_id);

CREATE TABLE assets (
  id                  TEXT PRIMARY KEY NOT NULL,
  asset_number        TEXT NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  category            TEXT NOT NULL,
  unit_id             TEXT NOT NULL REFERENCES units (id) ON DELETE RESTRICT,
  room_id             TEXT REFERENCES rooms (id) ON DELETE RESTRICT,
  responsible_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  status              TEXT NOT NULL CHECK (status IN ('TERSEDIA', 'DIPINJAM', 'PERBAIKAN', 'RUSAK')),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE INDEX idx_assets_unit_id ON assets (unit_id);
CREATE INDEX idx_assets_room_id ON assets (room_id);
CREATE INDEX idx_assets_responsible_user_id ON assets (responsible_user_id);
CREATE INDEX idx_assets_status ON assets (status);

CREATE TABLE loans (
  id                     TEXT PRIMARY KEY NOT NULL,
  requester_user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  unit_id                TEXT NOT NULL REFERENCES units (id) ON DELETE RESTRICT,
  approver_user_id       TEXT REFERENCES users (id) ON DELETE RESTRICT,
  purpose                TEXT NOT NULL,
  start_at               TEXT NOT NULL,
  end_at                 TEXT NOT NULL CHECK (end_at > start_at),
  status                 TEXT NOT NULL CHECK (status IN ('MENUNGGU', 'DISETUJUI', 'DITOLAK', 'DISERAHKAN', 'DIKEMBALIKAN', 'DIBATALKAN')),
  rejection_reason       TEXT,
  handed_over_at         TEXT,
  handed_over_by_user_id TEXT REFERENCES users (id) ON DELETE RESTRICT,
  returned_at            TEXT,
  returned_by_user_id    TEXT REFERENCES users (id) ON DELETE RESTRICT,
  return_condition       TEXT,
  is_late                INTEGER NOT NULL CHECK (is_late IN (0, 1)),
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL
);

CREATE INDEX idx_loans_requester_user_id ON loans (requester_user_id);
CREATE INDEX idx_loans_unit_id ON loans (unit_id);
CREATE INDEX idx_loans_approver_user_id ON loans (approver_user_id);
CREATE INDEX idx_loans_handed_over_by_user_id ON loans (handed_over_by_user_id);
CREATE INDEX idx_loans_returned_by_user_id ON loans (returned_by_user_id);
CREATE INDEX idx_loans_status ON loans (status);

CREATE TABLE loan_items (
  loan_id  TEXT NOT NULL REFERENCES loans (id) ON DELETE RESTRICT,
  asset_id TEXT NOT NULL REFERENCES assets (id) ON DELETE RESTRICT,
  PRIMARY KEY (loan_id, asset_id)
);

CREATE INDEX idx_loan_items_asset_id ON loan_items (asset_id);