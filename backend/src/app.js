import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createAuthRouter } from './auth/routes.js';

const defaultPagesDir = join(dirname(fileURLToPath(import.meta.url)), '../../frontend/src/pages');

export function createApp(db, { pagesDir = defaultPagesDir, nodeEnv = process.env.NODE_ENV } = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (request, response) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      response.json({ status: 'ok', database: 'ok' });
    } catch {
      response.status(503).json({ status: 'error', database: 'error' });
    }
  });

  const auth = createAuthRouter(db, { secureCookie: nodeEnv === 'production' });
  app.use('/api/auth', auth.router);

  app.use(express.static(pagesDir));

  app.use((request, response) => {
    response.status(404).type('text/plain').send('Not found');
  });

  // No stack traces or database details in the response or normal logs.
  app.use((error, request, response, next) => {
    console.error(`Request failed: ${error.name}`);
    response.status(500).type('text/plain').send('Internal server error');
  });

  return app;
}