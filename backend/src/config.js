import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));

// .env is optional; Node's loader keeps already-set variables (tests win over .env).
try {
  process.loadEnvFile(join(projectRoot, '.env'));
} catch {
  // No .env file in this checkout.
}

export function loadConfig(env = process.env) {
  const dataDir = resolve(projectRoot, env.DATA_DIR ?? 'data');
  return {
    projectRoot,
    dataDir,
    dbPath: resolve(projectRoot, env.DB_PATH ?? join(dataDir, 'campusasset.sqlite')),
    port: Number(env.PORT ?? 3000),
    nodeEnv: env.NODE_ENV ?? 'development',
  };
}