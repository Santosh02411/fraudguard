/** Request-size limit, SSRF guard on webhook targets, stable error codes, training-label provenance. */
jest.mock('../../models/mlClient');
jest.mock('../../middleware/rateLimiters', () => new Proxy({}, { get: () => (req, res, next) => next() }));
const request = require('supertest');
const app = require('../../app');
const db = require('../../config/database');
const config = require('../../config/env');
const { initSchema } = require('../../config/schema');
const labels = require('../../models/labelFeedbackRepository');

const V1 = '/api/v1';
const H = (t) => ({ Authorization: `Bearer ${t}` });
let user; let admin;
async function mk(name) {
  const password = 'Str0ng!Passw0rd1';
  await request(app).post(`${V1}/auth/register`).send({ username: name, email: `${name}@example.com`, password });
  return (await request(app).post(`${V1}/auth/login`).send({ username: name, password })).body.accessToken;
}
beforeAll(async () => {
  await initSchema();
  user = await mk('hard_user');
  admin = (await request(app).post(`${V1}/auth/login`).send({ username: 'admin', password: 'admin123' })).body.accessToken;
});

test('an oversized JSON body is refused with 413 and a stable code', async () => {
  const big = { amount: 1, merchant: 'x'.repeat(400 * 1024), category: 'food', location: 'New York, US', card_type: 'debit' };
  const r = await request(app).post(`${V1}/transactions`).set(H(user)).send(big);
  expect(r.status).toBe(413);
  expect(r.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
});

test('every error carries a stable code next to the human message', async () => {
  const cases = [
    [await request(app).get(`${V1}/transactions`), 401, 'UNAUTHORIZED'],
    [await request(app).get(`${V1}/feedback/labels`).set(H(user)), 403, 'FORBIDDEN'],
    [await request(app).get(`${V1}/transactions/999999`).set(H(user)), 404, 'NOT_FOUND'],
    [await request(app).post(`${V1}/transactions`).set(H(user)).send({}), 400, 'VALIDATION_FAILED'],
    [await request(app).get(`${V1}/no-such-route`), 404, 'NOT_FOUND'],
  ];
  for (const [res, status, code] of cases) { expect(res.status).toBe(status); expect(res.body.code).toBe(code); expect(typeof res.body.error).toBe('string'); }
});

describe('webhook SSRF guard (production-like settings)', () => {
  beforeAll(() => { config.webhooks.allowPrivateTargets = false; });
  afterAll(() => { config.webhooks.allowPrivateTargets = true; });
  test('private, loopback and metadata targets are refused at registration and on update', async () => {
    for (const url of ['https://169.254.169.254/latest', 'https://127.0.0.1/x', 'https://localhost/x', 'http://example.com/x', 'https://10.1.1.1/x']) {
      const r = await request(app).post(`${V1}/webhooks`).set(H(user)).send({ url, events: ['transaction.flagged'] });
      expect(r.status).toBe(400); expect(r.body.details.code).toBe('UNSAFE_WEBHOOK_URL');
    }
    const ok = await request(app).post(`${V1}/webhooks`).set(H(user)).send({ url: 'https://8.8.8.8/hook', events: ['transaction.flagged'] });
    expect(ok.status).toBe(201);
    const upd = await request(app).patch(`${V1}/webhooks/${ok.body.id}`).set(H(user)).send({ url: 'https://192.168.0.9/hook' });
    expect(upd.status).toBe(400);
  });
  test('delivery re-checks the target and never calls a blocked URL', async () => {
    const svc = require('../../services/webhookService');
    const spy = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, status: 200 });
    await db.run("INSERT INTO webhooks (user_id, url, secret, events, active) VALUES ((SELECT id FROM users WHERE username='hard_user'), 'https://127.0.0.1/x', 's', '[\"*\"]', 1)");
    svc.dispatch((await db.get("SELECT id FROM users WHERE username='hard_user'")).id, 'transaction.flagged', { t: 1 });
    await new Promise((r) => setTimeout(r, 300));
    // exact URL, not just the host: on a shared Postgres DB other test files' leftover webhooks may legitimately deliver to local receivers
    expect(spy.mock.calls.filter(([u]) => String(u) === 'https://127.0.0.1/x')).toHaveLength(0);
    spy.mockRestore();
  });
});

test('training-label import ignores verdicts recorded by the account holder themself', async () => {
  const hi = await request(app).post(`${V1}/transactions`).set(H(user)).set('User-Agent', 'h1').set('X-Forwarded-For', '198.51.100.77')
    .send({ amount: 100, merchant: 'DarkNet Market', category: 'electronics', location: 'New York, US', card_type: 'credit' });
  const alert = await db.get('SELECT id FROM alerts WHERE transaction_id = ?', [hi.body.transaction.id]);
  const own = await request(app).patch(`${V1}/alerts/${alert.id}/resolve`).set(H(user)).send({ verdict: 'false_positive', reason: 'customer_confirmed_legitimate' });
  expect(own.status).toBe(200); // an account holder may confirm their own transaction...
  const adminUser = { id: (await db.get("SELECT id FROM users WHERE username='admin'")).id, username: 'admin' };
  const r = await labels.importFromOutcomes(adminUser);
  expect(r.proposed).toBe(0); // ...but that is not an investigator verdict, so it can never become a training label
  expect((await labels.list({ status: 'proposed' })).labels.find((l) => l.transaction_id === hi.body.transaction.id)).toBeUndefined();
  void admin;
});
