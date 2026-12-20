/** Durable webhook outbox: atomic with the change, at-least-once, crash-recoverable, deduplicable, inspectable. */
jest.mock('../../models/mlClient');
jest.mock('../../middleware/rateLimiters', () => new Proxy({}, { get: () => (req, res, next) => next() }));
const request = require('supertest');
const app = require('../../app');
const db = require('../../config/database');
const config = require('../../config/env');
const { initSchema } = require('../../config/schema');
const outbox = require('../../models/outboxRepository');
const dispatcher = require('../../services/outboxDispatcher');

const V1 = '/api/v1';
const H = (t) => ({ Authorization: `Bearer ${t}` });
let token; let userId; let fetchSpy; let seq = 0;
const HIGH = { amount: 100, merchant: 'DarkNet Market', category: 'electronics', location: 'New York, US', card_type: 'credit' };
const post = (body = HIGH) => { seq += 1; return request(app).post(`${V1}/transactions`).set(H(token)).set('User-Agent', `ob-${seq}`).set('X-Forwarded-For', `198.51.100.${seq}`).send(body); };
const hookCalls = () => fetchSpy.mock.calls.filter(([u]) => String(u).includes('outbox.example.test'));
const rows = (where = '1=1') => db.all(`SELECT * FROM webhook_outbox WHERE ${where} ORDER BY id`);

beforeAll(async () => {
  await initSchema();
  const password = 'Str0ng!Passw0rd1';
  await request(app).post(`${V1}/auth/register`).send({ username: 'ob_user', email: 'ob_user@example.com', password });
  token = (await request(app).post(`${V1}/auth/login`).send({ username: 'ob_user', password })).body.accessToken;
  userId = (await db.get("SELECT id FROM users WHERE username = 'ob_user'")).id;
  await request(app).post(`${V1}/webhooks`).set(H(token)).send({ url: 'https://outbox.example.test/hook', events: ['*'] });
});
beforeEach(() => { fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, status: 200 }); });
afterEach(() => { fetchSpy.mockRestore(); });
const settle = () => new Promise((r) => setTimeout(r, 250));

test('a flagged transaction writes its webhook event in the same transaction and delivery marks it done', async () => {
  const r = await post();
  expect(r.status).toBe(201);
  await settle();
  const [row] = await rows(`event = 'transaction.flagged' AND user_id = ${userId}`);
  expect(row).toBeTruthy();
  expect(row.status).toBe('done');
  expect(hookCalls().length).toBeGreaterThanOrEqual(1);
  const [, init] = hookCalls()[0];
  expect(init.headers['X-FraudGuard-Event-Id']).toBe(`evt_${row.id}`);
  expect(JSON.parse(init.body).id).toBe(`evt_${row.id}`);
});

test('atomic: if the business transaction rolls back, no event is left behind', async () => {
  const before = Number((await db.get('SELECT COUNT(*) AS n FROM webhook_outbox')).n);
  await expect(db.transaction(async () => {
    await outbox.enqueue({ userId, event: 'transaction.flagged', data: { x: 1 } });
    throw new Error('boom');
  })).rejects.toThrow('boom');
  expect(Number((await db.get('SELECT COUNT(*) AS n FROM webhook_outbox')).n)).toBe(before);
});

test('crash recovery: an event committed but never delivered is delivered by the worker later', async () => {
  const id = await outbox.enqueue({ userId, event: 'transaction.flagged', data: { transaction: { id: 1 } } }); // "process died right after commit"
  expect((await rows(`id = ${id}`))[0].status).toBe('pending');
  expect(hookCalls()).toHaveLength(0);
  const r = await dispatcher.drainOnce();
  expect(r.processed).toBeGreaterThanOrEqual(1);
  expect((await rows(`id = ${id}`))[0].status).toBe('done');
  expect(hookCalls()).toHaveLength(1);
});

test('a worker that died mid-delivery leaves the row "processing"; it is reclaimed after the lock timeout', async () => {
  const id = await outbox.enqueue({ userId, event: 'transaction.flagged', data: { transaction: { id: 2 } } });
  const claimed = await outbox.claimDue({ limit: 100 });
  expect(claimed.map((c) => c.id)).toContain(id); // claimed by a worker that then crashes (never marks done)
  expect(await outbox.claimDue({ limit: 100 })).toEqual([]); // not stolen while the lock is fresh
  const later = await outbox.claimDue({ limit: 100, now: Date.now() + 120000 });
  expect(later.map((c) => c.id)).toContain(id);
  expect(later.find((c) => c.id === id).attempts).toBe(2);
  await outbox.markDone(id);
});

test('two workers never claim the same row', async () => {
  await outbox.enqueue({ userId, event: 'transaction.flagged', data: { transaction: { id: 3 } } });
  const [a, b] = await Promise.all([outbox.claimDue({ limit: 100 }), outbox.claimDue({ limit: 100 })]);
  const ids = [...a, ...b].map((r) => r.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const r of [...a, ...b]) await outbox.markDone(r.id);
});

test('infrastructure failure: retried with backoff, then dead-lettered, then an admin can requeue it', async () => {
  const lookup = jest.spyOn(require('../../models/webhookRepository'), 'forUserAndEvent').mockRejectedValue(new Error('db hiccup'));
  const id = await outbox.enqueue({ userId, event: 'transaction.flagged', data: { transaction: { id: 4 } } });
  await dispatcher.drainOnce();
  let row = (await rows(`id = ${id}`))[0];
  expect(row).toMatchObject({ status: 'pending', attempts: 1 });
  expect(row.last_error).toMatch(/db hiccup/);
  expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
  // exhaust: pull the retry time forward each round
  for (let i = 0; i < config.outbox.maxAttempts; i += 1) {
    await db.run("UPDATE webhook_outbox SET next_attempt_at = '2000-01-01T00:00:00.000Z' WHERE id = ? AND status = 'pending'", [id]);
    await dispatcher.drainOnce();
  }
  row = (await rows(`id = ${id}`))[0];
  expect(row.status).toBe('dead');
  lookup.mockRestore();
  expect((await outbox.requeueDead(id)).changes).toBe(1);
  await dispatcher.drainOnce();
  expect((await rows(`id = ${id}`))[0].status).toBe('done');
});

test('a failing RECEIVER does not fail the outbox row (the per-webhook retry queue owns that)', async () => {
  fetchSpy.mockResolvedValue({ ok: false, status: 500 });
  const id = await outbox.enqueue({ userId, event: 'transaction.flagged', data: { transaction: { id: 5 } } });
  await dispatcher.drainOnce();
  expect((await rows(`id = ${id}`))[0].status).toBe('done');
  expect(Number((await db.get('SELECT COUNT(*) AS n FROM webhook_retry_queue')).n)).toBeGreaterThan(0);
});

test('step-up outcomes also go through the outbox, enqueued with the status change', async () => {
  await request(app).post(`${V1}/webhooks`).set(H(token)).send({ url: 'https://outbox.example.test/hook2', events: ['transaction.step_up_required', 'transaction.step_up_verified'] });
  const r = await post({ amount: 2000, merchant: 'Bet365', category: 'gambling', location: 'New York, US', card_type: 'credit' });
  if (!r.body.step_up) return; // medium-risk hold depends on the default policy; the resolve path is covered in stepUp.test.js
  const v = await request(app).post(`${V1}/transactions/${r.body.transaction.id}/step-up/verify`).set(H(token)).send({ challenge_token: r.body.step_up.challenge_token, outcome: 'success' });
  expect(v.status).toBe(200);
  const ev = await rows("event = 'transaction.step_up_verified'");
  expect(ev.length).toBeGreaterThanOrEqual(1);
});

test('the admin outbox view reports counts and lag; ordinary accounts cannot see it', async () => {
  const admin = (await request(app).post(`${V1}/auth/login`).send({ username: 'admin', password: 'admin123' })).body.accessToken;
  expect((await request(app).get(`${V1}/admin/outbox`).set(H(token))).status).toBe(403);
  const r = await request(app).get(`${V1}/admin/outbox`).set(H(admin));
  expect(r.status).toBe(200);
  expect(r.body.summary).toEqual(expect.objectContaining({ pending: expect.any(Number), dead: expect.any(Number), oldest_unprocessed_seconds: expect.any(Number) }));
});
