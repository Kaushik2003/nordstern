import express from 'express';
import { sdkRouter } from './sdk.js';
import { v1Router } from './v1.js';

// App factory (separate from index.ts so tests can mount it without booting workers/DB migrations).
export function createApp() {
  const app = express();

  app.use(express.json({ limit: '20kb' }));

  // Log every incoming request for observability (path only — never query strings, which can carry data).
  app.use((req, _res, next) => {
    console.log(`[aggregator] ${req.method} ${req.path}`);
    next();
  });

  // Legacy API — un-prefixed, shapes unchanged for existing Nordstern apps.
  app.use('/', sdkRouter);
  // Public versioned API (@nordstern/sdk). Only /v1/* is meant to be exposed at the edge.
  app.use('/', v1Router);

  return app;
}
