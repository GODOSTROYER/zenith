import express from 'express';

export function createApp(sample) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('query parser', false);
  app.enable('strict routing');
  app.enable('case sensitive routing');
  app.use((req, res, next) => {
    res.set({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
    if (req.method !== 'GET') return res.set('Allow', 'GET').status(405).json({error: 'method_not_allowed'});
    next();
  });
  app.get('/', (_req, res) => res.json({service: 'read-only-postgres-example', health: '/healthz', sample: '/db/sample'}));
  app.get('/healthz', (_req, res) => res.json({status: 'ok'})); // Process liveness only. Never calls sample.
  app.get('/db/sample', async (req, res) => {
    if (req.originalUrl !== '/db/sample') return res.status(400).json({error: 'parameters_not_supported'});
    const result = await sample();
    if (result.status === 429) res.set('Retry-After', '2');
    res.status(result.status).json(result.body);
  });
  app.use((_req, res) => res.status(404).json({error: 'not_found'}));
  app.use((_error, _req, res, _next) => res.status(503).json({error: 'unavailable'}));
  return app;
}
