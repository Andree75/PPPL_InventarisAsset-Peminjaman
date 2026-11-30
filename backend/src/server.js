import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { openDatabase } from './db/index.js';
import { migrate } from './db/migrate.js';
import { seed } from './db/seed.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);
migrate(db);

if (config.nodeEnv !== 'production') {
  seed(db, { nodeEnv: config.nodeEnv });
}

createApp(db).listen(config.port, () => {
  console.log(`CampusAsset listening on http://localhost:${config.port}`);
});