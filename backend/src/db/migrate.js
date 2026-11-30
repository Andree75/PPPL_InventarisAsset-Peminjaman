import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export function migrate(db, migrationsDir = defaultDir) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       TEXT PRIMARY KEY NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((row) => row.name));
  const files = readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort();
  const record = db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)');

  for (const file of files) {
    if (applied.has(file)) continue;
    db.exec('BEGIN');
    try {
      db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
      record.run(file, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return files.length;
}

if (import.meta.main) {
  const { loadConfig } = await import('../config.js');
  const { openDatabase } = await import('./index.js');
  const config = loadConfig();
  const db = openDatabase(config.dbPath);
  migrate(db);
  db.close();
  console.log(`Migrations applied: ${config.dbPath}`);
}