import { rmSync } from 'node:fs';
import { assertInsideDataDir, openDatabase } from './index.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';

// Development/test only: drops the configured SQLite file, then migrates and seeds it again.
export function resetDatabase(config) {
  if (config.nodeEnv === 'production') throw new Error('Reset is disabled when NODE_ENV=production');
  const target = assertInsideDataDir(config.dbPath, config.dataDir);

  for (const file of [target, `${target}-wal`, `${target}-shm`]) {
    rmSync(file, { force: true });
  }

  const db = openDatabase(target);
  migrate(db);
  seed(db, { nodeEnv: config.nodeEnv });
  return db;
}

if (import.meta.main) {
  const { loadConfig } = await import('../config.js');
  const config = loadConfig();
  const db = resetDatabase(config);
  db.close();
  console.log(`Database reset: ${config.dbPath}`);
}