jest.mock('../../models/mlClient');
const request = require('supertest');
const app = require('../../app');
const { initSchema } = require('../../config/schema');
const lifecycle = require('../../services/lifecycle');

beforeAll(async () => { await initSchema(); });
afterEach(() => lifecycle.resetForTests());

test('liveness never depends on anything else', async () => {
  const r = await request(app).get('/api/v1/health/live');
  expect(r.status).toBe(200); expect(r.body.status).toBe('alive');
});

test('readiness reports ready, with worker status and no caching', async () => {
  const r = await request(app).get('/api/v1/health/ready');
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ status: 'ready', checks: { database: 'ok', draining: false } });
  expect(r.headers['cache-control']).toBe('no-store');
  expect(Array.isArray(r.body.workers)).toBe(true);
});

test('a stale critical worker makes readiness "degraded" (still 200) and names the worker', async () => {
  const w = lifecycle.register('retry_worker', { intervalMs: 1000 });
  w.lastRunAt = Date.now() - 60000;
  const r = await request(app).get('/api/v1/health/ready');
  expect(r.status).toBe(200); expect(r.body.status).toBe('degraded');
  expect(r.body.workers.find((x) => x.name === 'retry_worker').status).toBe('stale');
});

test('while draining, readiness answers 503 so the load balancer stops routing here', async () => {
  await lifecycle.shutdown({ server: null, exit: () => {} });
  const r = await request(app).get('/api/v1/health/ready');
  expect(r.status).toBe(503); expect(r.body).toMatchObject({ status: 'not_ready', checks: { draining: true } });
  expect((await request(app).get('/api/v1/health/live')).status).toBe(200); // still alive while draining
});
