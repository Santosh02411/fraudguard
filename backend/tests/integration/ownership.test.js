/** Ownership: user B can never read or change user A's resources, and listings/exports contain only the caller's rows. */
jest.mock('../../models/mlClient');
jest.mock('../../middleware/rateLimiters', () => new Proxy({}, { get: () => (req, res, next) => next() }));
const request = require('supertest');
const app = require('../../app');
const db = require('../../config/database');
const { initSchema } = require('../../config/schema');

const V1 = '/api/v1';
const H = (t) => ({ Authorization: `Bearer ${t}` });
let a; let b; let txnId; let alertId; let disputeId; let hookId; let keyId; let seq = 0;

async function mk(name) {
  const password = 'Str0ng!Passw0rd1';
  await request(app).post(`${V1}/auth/register`).send({ username: name, email: `${name}@example.com`, password });
  return (await request(app).post(`${V1}/auth/login`).send({ username: name, password })).body.accessToken;
}
const denied = (res, label) => { if (![403, 404].includes(res.status)) throw new Error(`${label}: got ${res.status} ${JSON.stringify(res.body)}`); };

beforeAll(async () => {
  await initSchema();
  a = await mk('own_a'); b = await mk('own_b');
  seq += 1;
  const t = await request(app).post(`${V1}/transactions`).set(H(a)).set('User-Agent', 'own-a').set('X-Forwarded-For', `203.0.113.${seq}`)
    .send({ amount: 100, merchant: 'DarkNet Market', category: 'electronics', location: 'New York, US', card_type: 'credit' });
  txnId = t.body.transaction.id;
  alertId = (await db.get('SELECT id FROM alerts WHERE transaction_id = ?', [txnId])).id;
  disputeId = (await request(app).post(`${V1}/disputes`).set(H(a)).send({ transaction_id: txnId, reason: 'not mine' })).body.dispute.id;
  hookId = (await request(app).post(`${V1}/webhooks`).set(H(a)).send({ url: 'https://example.com/h', events: ['transaction.flagged'] })).body.id;
  keyId = (await request(app).post(`${V1}/api-keys`).set(H(a)).send({ name: 'a-key' })).body.id;
});

test('owner can reach their own resources (control)', async () => {
  expect((await request(app).get(`${V1}/transactions/${txnId}`).set(H(a))).status).toBe(200);
  expect((await request(app).get(`${V1}/alerts/${alertId}`).set(H(a))).status).toBe(200);
  expect((await request(app).get(`${V1}/disputes/${disputeId}`).set(H(a))).status).toBe(200);
});

test('another account cannot read or act on a transaction, its step-up state, alert, explanation or dispute', async () => {
  denied(await request(app).get(`${V1}/transactions/${txnId}`).set(H(b)), 'call1');
  denied(await request(app).get(`${V1}/transactions/${txnId}/step-up`).set(H(b)), 'call2');
  denied(await request(app).post(`${V1}/transactions/${txnId}/step-up/verify`).set(H(b)).send({ challenge_token: 'x'.repeat(20), outcome: 'success' }), 'call3');
  denied(await request(app).get(`${V1}/alerts/${alertId}`).set(H(b)), 'call4');
  denied(await request(app).get(`${V1}/alerts/${alertId}/explanation`).set(H(b)), 'call5');
  denied(await request(app).patch(`${V1}/alerts/${alertId}/resolve`).set(H(b)).send({ verdict: 'false_positive' }), 'call6');
  denied(await request(app).patch(`${V1}/alerts/bulk-resolve`).set(H(b)).send({ alertIds: [alertId], verdict: 'false_positive' }), 'call7');
  denied(await request(app).get(`${V1}/disputes/${disputeId}`).set(H(b)), 'call8');
  denied(await request(app).post(`${V1}/disputes`).set(H(b)).send({ transaction_id: txnId }), 'call9');
  const row = await db.get('SELECT resolved, verdict FROM alerts WHERE id = ?', [alertId]);
  expect(Number(row.resolved)).toBe(0); expect(row.verdict).toBeNull(); // nothing changed
});

test('another account cannot see, edit or delete webhooks and API keys', async () => {
  denied(await request(app).get(`${V1}/webhooks/${hookId}/deliveries`).set(H(b)), 'call10');
  denied(await request(app).patch(`${V1}/webhooks/${hookId}`).set(H(b)).send({ active: false }), 'call11');
  denied(await request(app).delete(`${V1}/webhooks/${hookId}`).set(H(b)), 'call12');
  denied(await request(app).delete(`${V1}/api-keys/${keyId}`).set(H(b)), 'call13');
  expect((await request(app).get(`${V1}/webhooks`).set(H(b))).body.webhooks).toEqual([]);
  expect((await request(app).get(`${V1}/api-keys`).set(H(b))).body.apiKeys).toEqual([]);
  expect(await db.get('SELECT id FROM webhooks WHERE id = ?', [hookId])).toBeTruthy();
});

test('listings and CSV exports contain only the caller\'s own rows', async () => {
  const txns = await request(app).get(`${V1}/transactions`).set(H(b));
  expect(txns.body.transactions).toEqual([]);
  expect((await request(app).get(`${V1}/alerts`).set(H(b))).body.alerts).toEqual([]);
  expect((await request(app).get(`${V1}/disputes`).set(H(b))).body.disputes).toEqual([]);
  for (const p of ['transactions', 'alerts', 'disputes']) {
    const csv = await request(app).get(`${V1}/${p}/export`).set(H(b));
    expect(csv.status).toBe(200);
    expect(csv.text.trim().split('\n').length).toBeLessThanOrEqual(1); // header only
  }
  const own = await request(app).get(`${V1}/transactions/export`).set(H(a));
  expect(own.text.trim().split('\n').length).toBeGreaterThan(1);
});

test('an ordinary account cannot record loss/recovered amounts on its own alert', async () => {
  const r = await request(app).patch(`${V1}/alerts/${alertId}/resolve`).set(H(a)).send({ verdict: 'confirmed_fraud', reason: 'stolen_card', loss_amount: 50 });
  expect(r.status).toBe(403);
});
