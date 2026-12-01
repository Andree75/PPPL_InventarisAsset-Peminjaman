-- US-03: append-only audit log. Only the audit service inserts rows; three triggers make every row immutable
-- (SPEC §2). The BEFORE INSERT guard closes `INSERT OR REPLACE`, which rewrites an existing row without ever
-- firing the UPDATE/DELETE triggers.
CREATE TABLE audit_events (
  id             TEXT PRIMARY KEY NOT NULL,
  action         TEXT NOT NULL CHECK (action IN ('ASSET_UPDATE', 'USER_ROLE_UPDATE')),
  actor_user_id  TEXT NOT NULL REFERENCES users (id),
  actor_username TEXT NOT NULL,
  actor_role     TEXT NOT NULL,
  entity_type    TEXT NOT NULL CHECK (entity_type IN ('ASSET', 'USER')),
  entity_id      TEXT NOT NULL,
  changes        TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE INDEX idx_audit_events_entity ON audit_events (entity_type, entity_id);

CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events is append-only');
END;

CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events is append-only');
END;

CREATE TRIGGER audit_events_no_rewrite BEFORE INSERT ON audit_events
WHEN EXISTS (SELECT 1 FROM audit_events WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'audit_events is append-only');
END;