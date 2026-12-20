/** Export caps are explicit and visible; API version headers; deprecation signal on the unversioned alias. */
jest.mock('../../models/mlClient');
jest.mock('../../middleware/rateLimiters', () => new Proxy({}, { get: () => (req, res, next) => next() }));
const request = require('supertest');
const app = require('../../app');
const db = require('../../config/database');
const config = require('../../config/env');
const { initSchema } = require('../../config/schema');

const V1 = '/api/v1';
const H = (t) => ({ Authorization: `Bearer ${t}` });
let a; let b; let admin; let aId; let bId;
async function mk(name) {
  const password = 'Str0ng!Passw0rd1';
  await request(app).post(`${V1}/auth/register`).send({ username: name, email: `${name}@example.com`, password });
  return (await request(app).post(`${V1}/auth/login`).send({ username: name, password })).body.accessToken;
}
const seed = async (uid, n) => {
  const ids = [];
  for (let i = 0; i < n; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const r = await db.insert("INSERT INTO transactions (user_id, amount, merchant, category, location, card_type, risk_level) VALUES (?, ?, 'm', 'food', 'New York, US', 'debit', 'low')", [uid, 5 + i]);
    ids.push(r.lastInsertRowid);
  }
  return ids;
};

beforeAll(async () => {
  await initSchema();
  a = await mk('exp_a'); b = await mk('exp_b');
  admin = (await request(app).post(`${V1}/auth/login`).send({ username: 'admin', password: 'admin123' })).body.accessToken;
  aId = (await db.get("SELECT id FROM users WHERE username = 'exp_a'")).id;
  bId = (await db.get("SELECT id FROM users WHERE username = 'exp_b'")).id;
  const aTx = await seed(aId, 7);
  const bTx = await seed(bId, 3);
  for (const t of [...aTx.slice(0, 4), ...bTx.slice(0, 2)]) {
    // eslint-disable-next-line no-await-in-loop
    await db.run("INSERT INTO disputes (transaction_id, amount_disputed, reason, status, opened_by) VALUES (?, 5, 'not mine', 'open', (SELECT user_id FROM transactions WHERE id = ?))", [t, t]);
  }
});
afterEach(() => { config.exportRowCap = 10000; });

describe('CSV exports state whether they were truncated', () => {
  test('under the cap: not truncated, full row count', async () => {
    const r = await request(app).get(`${V1}/transactions/export`).set(H(a));
    expect(r.status).toBe(200);
    expect(r.headers['x-export-truncated']).toBe('false');
    expect(r.headers['x-export-row-count']).toBe('7');
    expect(r.text.trim().split('\n')).toHaveLength(8); // header + 7
  });
  test('over the cap: trimmed to the cap and flagged', async () => {
    config.exportRowCap = 5;
    for (const path of ['transactions/export', 'disputes/export']) {
      const r = await request(app).get(`${V1}/${path}`).set(H(admin));
      expect(r.status).toBe(200);
      expect(r.headers['x-export-row-cap']).toBe('5');
      expect(r.headers['x-export-truncated']).toBe('true');
      expect(Number(r.headers['x-export-row-count'])).toBe(5);
    }
    const mine = await request(app).get(`${V1}/transactions/export`).set(H(a));
    expect(mine.headers['x-export-truncated']).toBe('true');
    expect(mine.text.trim().split('\n')).toHaveLength(6);
  });
  test('the account data export reports truncation per section', async () => {
    config.exportRowCap = 5;
    const r = await request(app).get(`${V1}/auth/me/export`).set(H(a));
    expect(r.body.truncated.transactions).toBe(true);
    expect(r.body.transactions).toHaveLength(5);
    const ok = await request(app).get(`${V1}/auth/me/export`).set(H(b));
    expect(ok.body.truncated.transactions).toBe(false);
  });
});

describe('disputes are scoped in SQL and bounded', () => {
  test('a user sees only their own disputes; an admin sees all', async () => {
    const mine = await request(app).get(`${V1}/disputes`).set(H(a));
    expect(mine.body.disputes).toHaveLength(4);
    expect(mine.body.disputes.every((d) => d.account_username === 'exp_a')).toBe(true);
    expect(mine.body.truncated).toBe(false);
    const theirs = await request(app).get(`${V1}/disputes`).set(H(b));
    expect(theirs.body.disputes).toHaveLength(2);
    const all = await request(app).get(`${V1}/disputes`).set(H(admin));
    expect(all.body.disputes.length).toBeGreaterThanOrEqual(6);
    const csv = await request(app).get(`${V1}/disputes/export`).set(H(b));
    expect(csv.text.trim().split('\n')).toHaveLength(3);
    expect(csv.text).not.toContain('exp_a');
  });
});

describe('versioning', () => {
  test('/api/v1 responses name the version and are not deprecated', async () => {
    const r = await request(app).get(`${V1}/health/live`);
    expect(r.headers['x-api-version']).toBe('v1');
    expect(r.headers.deprecation).toBeUndefined();
  });
  test('the unversioned /api alias still works but is marked deprecated with a successor link', async () => {
    const r = await request(app).get('/api/health/live?x=1');
    expect(r.status).toBe(200);
    expect(r.headers['x-api-version']).toBe('v1');
    expect(r.headers.deprecation).toBe('true');
    expect(r.headers.link).toBe('</api/v1/health/live>; rel="successor-version"');
  });
});
