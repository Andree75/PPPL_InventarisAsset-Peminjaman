import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Reset deletes a file, so the configured path must stay inside the configured data directory.
export function assertInsideDataDir(dbPath, dataDir) {
  const target = resolve(dbPath);
  const rel = relative(resolve(dataDir), target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Database path is outside the data directory: ${target}`);
  }
  return target;
}

export function openDatabase(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}