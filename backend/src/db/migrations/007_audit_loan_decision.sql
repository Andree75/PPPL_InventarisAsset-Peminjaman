-- US-09: LOAN_APPROVE and LOAN_REJECT audit actions. SQLite cannot ALTER a CHECK constraint, so the audit
-- table is rebuilt with the extended action list; the three append-only triggers are recreated (SPEC-US-09
-- decision E), following the 006 pattern.
CREATE TABLE audit_events_new (
  id             TEXT PRIMARY KEY NOT NULL,
  action         TEXT NOT NULL CHECK (action IN ('ASSET_UPDATE', 'ASSET_CREATE', 'ASSET_STATUS_CHANGE', 'ASSET_LOCATION_CHANGE', 'USER_ROLE_UPDATE', 'ROOM_CREATE', 'ROOM_UPDATE', 'ROOM_DEACTIVATE', 'ROOM_REACTIVATE', 'LOAN_CREATE', 'LOAN_APPROVE', 'LOAN_REJECT')),
  actor_user_id  TEXT NOT NULL REFERENCES users (id),
  actor_username TEXT NOT NULL,
  actor_role     TEXT NOT NULL,
  entity_type    TEXT NOT NULL CHECK (entity_type IN ('ASSET', 'USER', 'ROOM', 'LOAN')),
  entity_id      TEXT NOT NULL,
  changes        TEXT NOT NULL,
  created_at     TEXT NOT NULL
);

INSERT INTO audit_events_new SELECT * FROM audit_events;

DROP TABLE audit_events;

ALTER TABLE audit_events_new RENAME TO audit_events;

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
