jest.mock('../../models/mlClient');
const request = require('supertest');
const app = require('../../app');
const db = require('../../config/database');
const { initSchema } = require('../../config/schema');

const API = '/api/v1';
const A = (t) => ({ Authorization: `Bearer ${t}` });
let admin; let userTok; let u1; let u2; let seq = 0;
const DAY = 86400000;

async function mkTxn(userId, { amount = 20, device = 'devA', ip = '8.8.4.4', location = 'NYC', daysAgo = 0, alert = false, severity = 'high', score = 10, level = 'low', synthetic = 0, dueInMin = -60 } = {}) {
  seq += 1;
  const at = new Date(Date.now() - daysAgo * DAY).toISOString();
  const { lastInsertRowid } = await db.insert(
    `INSERT INTO transactions (user_id, amount, merchant, category, location, card_type, device_fingerprint, ip_address, fraud_score, risk_level, status, created_at, is_synthetic, scoring_method, fraud_reasons)
     VALUES (?, ?, ?, 'food', ?, 'credit', ?, ?, ?, ?, 'completed', ?, ?, 'rule_engine_fallback', '[]')`, [userId, amount, `Shop${seq % 4}`, location, device, ip, score, level, at, synthetic]);
  let aid = null;
  if (alert) aid = Number((await db.insert('INSERT INTO alerts (transaction_id, user_id, message, risk_level, severity, status, created_at, due_at, resolved) VALUES (?, ?, ?, ?, ?, \'open\', ?, ?, 0)', [lastInsertRowid, userId, 'x', level, severity, new Date(Date.now() - 5 * 3600000).toISOString(), new Date(Date.now() + dueInMin * 60000).toISOString()])).lastInsertRowid);
  return { tid: Number(lastInsertRowid), aid };
}

beforeAll(async () => {
  await initSchema();
  const login = async (u, p) => (await request(app).post(`${API}/auth/login`).send({ username: u, password: p })).body.accessToken;
  admin = await login('admin', 'admin123');
  for (const n of ['ws_one', 'ws_two']) await request(app).post(`${API}/auth/register`).send({ username: n, email: `${n}@example.com`, password: 'Str0ng!Passw0rd1' });
  userTok = await login('ws_one', 'Str0ng!Passw0rd1');
  u1 = (await db.get("SELECT id FROM users WHERE username='ws_one'")).id; u2 = (await db.get("SELECT id FROM users WHERE username='ws_two'")).id;
});

describe('access', () => {
  test.each(['/workspace/overview', '/workspace/queue', '/workspace/transactions/1/intelligence', '/workspace/transactions/compare?ids=1,2'])('%s is admin-only', async (p) => {
    expect((await request(app).get(API + p)).status).toBe(401);
    expect((await request(app).get(API + p).set(A(userTok))).status).toBe(403);
  });
});

describe('queue and overview reflect real data', () => {
  let high; let med; let caseId;
  beforeAll(async () => {
    high = await mkTxn(u1, { alert: true, severity: 'critical', level: 'high', score: 95, amount: 900 });
    med = await mkTxn(u2, { alert: true, severity: 'medium', level: 'medium', score: 50, dueInMin: 120 });
    const r = await request(app).post(`${API}/investigations`).set(A(admin)).send({ title: 'Linked pair', alertIds: [high.aid] });
    caseId = r.body.investigation.id;
  });

  test('alerts that belong to an open case are folded into that case, not listed twice', async () => {
    const q = (await request(app).get(`${API}/workspace/queue?limit=100`).set(A(admin))).body;
    expect(q.items.filter((i) => i.type === 'alert' && i.id === high.aid)).toHaveLength(0);
    const c = q.items.find((i) => i.type === 'case' && i.id === caseId);
    expect(c).toMatchObject({ priority: 'critical', open_alerts: 1, links: { case_id: caseId } });
    expect(q.items.find((i) => i.type === 'alert' && i.id === med.aid)).toMatchObject({ priority: 'medium', overdue: false, links: { transaction_id: med.tid, user_id: u2 } });
  });

  test('ordered by priority, then overdue, then age', async () => {
    const q = (await request(app).get(`${API}/workspace/queue?limit=100`).set(A(admin))).body;
    const ranks = q.items.map((i) => ({ critical: 0, high: 1, medium: 2, low: 3 }[i.priority]));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });

  test('filters: priority, type, unassigned, mine', async () => {
    expect((await request(app).get(`${API}/workspace/queue?priority=medium&type=alert`).set(A(admin))).body.items.every((i) => i.priority === 'medium' && i.type === 'alert')).toBe(true);
    expect((await request(app).get(`${API}/workspace/queue?assignee=unassigned`).set(A(admin))).body.items.every((i) => !i.assignee)).toBe(true);
    expect((await request(app).get(`${API}/workspace/queue?mine=true`).set(A(admin))).body.total).toBe(0);
  });

  test('rejects bad filters', async () => {
    expect((await request(app).get(`${API}/workspace/queue?priority=urgent`).set(A(admin))).status).toBe(400);
    expect((await request(app).get(`${API}/workspace/queue?limit=500`).set(A(admin))).status).toBe(400);
  });

  test('resolving the alert removes it from the queue and the overview moves with it', async () => {
    const before = (await request(app).get(`${API}/workspace/overview`).set(A(admin))).body;
    await db.run("UPDATE alerts SET resolved = 1, status = 'resolved', verdict = 'false_positive', resolved_at = ? WHERE id = ?", [new Date().toISOString(), med.aid]);
    const after = (await request(app).get(`${API}/workspace/overview`).set(A(admin))).body;
    expect(after.pressure.queue_total).toBe(before.pressure.queue_total - 1);
    expect(after.activity.some((a) => a.kind === 'alert_resolved' && a.ref.id === med.aid)).toBe(true);
    expect(after.flow_7d.reduce((s, d) => s + d.resolved, 0)).toBeGreaterThanOrEqual(1);
  });

  test('overview shape: urgent cases, high-risk alerts, clusters, activity', async () => {
    const o = (await request(app).get(`${API}/workspace/overview`).set(A(admin))).body;
    expect(o.urgent_cases.map((c) => c.id)).toContain(caseId);
    expect(o.pressure.unresolved_high_risk).toBeGreaterThanOrEqual(0);
    expect(o.clusters).toMatchObject({ available: true });
    expect(Array.isArray(o.activity)).toBe(true);
    expect(o.flow_7d).toHaveLength(7);
  });
});

describe('transaction intelligence', () => {
  let subject; let sharedWith; let uI; let uJ;
  beforeAll(async () => {
    const mkUser = async (n) => Number((await db.insert("INSERT INTO users (username, email, password, role, email_verified) VALUES (?, ?, 'x', 'user', 1)", [n, `${n}@example.com`])).lastInsertRowid);
    uI = await mkUser('intel_i'); uJ = await mkUser('intel_j');
    for (let i = 1; i <= 14; i++) await mkTxn(uI, { amount: 20 + (i % 4), daysAgo: 20 - i, device: 'home', location: 'NYC' });
    sharedWith = await mkTxn(uJ, { device: 'rare-device', ip: '203.0.113.9', daysAgo: 3 });
    subject = await mkTxn(uI, { amount: 1500, device: 'rare-device', ip: '203.0.113.9', location: 'Lagos, NG', alert: true, level: 'high', score: 88, severity: 'high' });
  });
  const get = (id) => request(app).get(`${API}/workspace/transactions/${id}/intelligence`).set(A(admin));

  test('separates recorded facts, decision, ML, rules and fallback', async () => {
    const v = (await get(subject.tid)).body;
    expect(v.transaction).toMatchObject({ id: subject.tid, amount: 1500, provenance: { kind: 'recorded_fact' } });
    expect(v.explanation.ml.provenance.kind).toBe('model_output');
    expect(v.explanation.rules.provenance.kind).toBe('rule_output');
    expect(v.explanation.fallback.used).toBe(true);
    expect(v.explanation.ml.attribution.caveat).toMatch(/not proof/);
    expect(v.behaviour.provenance.kind).toBe('derived_from_history');
  });

  test('a decision recorded before snapshots existed says so and invents nothing', async () => {
    const v = (await get(subject.tid)).body;
    expect(v.decision.snapshot.status).toBe('not_captured');
    expect(v.decision.snapshot.note).toMatch(/not captured/);
    expect(v.features.items).toEqual([]);
    expect(v.decision.versions.ruleset_version).toBeNull();
    expect(v.decision.outcome.decided_by).toBe('fallback');
  });

  test('behaviour comes from this account\'s own earlier history', async () => {
    const b = (await get(subject.tid)).body.behaviour;
    expect(b.prior_transactions).toBe(14);
    expect(b.amount.exceeds_previous_max).toBe(true);
    expect(b.amount.ratio_to_median).toBeGreaterThan(50);
    expect(b.device).toMatchObject({ new_for_account: true });
    expect(b.location).toMatchObject({ new_for_account: true });
  });

  test('another account\'s transactions never become this account\'s baseline', async () => {
    const b = (await get(sharedWith.tid)).body.behaviour;
    expect(b.prior_transactions).toBe(0);
    expect(b.amount.available).toBe(false);
  });

  test('links: alert, shared device/IP with the other account, timeline in order with the current marked', async () => {
    const v = (await get(subject.tid)).body;
    expect(v.links.alert).toMatchObject({ id: subject.aid, severity: 'high' });
    expect(v.links.device).toMatchObject({ other_accounts: 1, hub: false });
    expect(v.links.device.accounts[0]).toMatchObject({ user_id: uJ });
    expect(v.links.ip.private_address).toBe(false);
    const times = v.timeline.map((e) => Date.parse(e.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(v.timeline.filter((e) => e.current)).toHaveLength(1);
  });

  test('a widely shared identifier is reported as shared infrastructure, not as a link', async () => {
    const hub = await mkTxn(uI, { device: 'hub-device' });
    const users = [];
    for (let i = 0; i < 9; i++) {
      const id = Number((await db.insert("INSERT INTO users (username, email, password, role, email_verified) VALUES (?, ?, 'x', 'user', 1)", [`hubber${i}`, `hubber${i}@example.com`])).lastInsertRowid);
      users.push(id); await mkTxn(id, { device: 'hub-device' });
    }
    const v = (await get(hub.tid)).body;
    expect(v.links.device).toMatchObject({ hub: true, accounts: [] });
    expect(v.links.device.note).toMatch(/shared infrastructure/);
  });

  test('a captured snapshot is shown as recorded model inputs', async () => {
    const t = await mkTxn(uI, { amount: 50 });
    const row = await db.get('SELECT * FROM transactions WHERE id = ?', [t.tid]);
    const { buildDecisionSpec } = require('../../services/decisionSnapshot');
    const decisionRepository = require('../../models/decisionRepository');
    await decisionRepository.append(t.tid, buildDecisionSpec({
      analysis: { fraud_score: 12, risk_level: 'low', is_fraud: false, scoring_method: 'ml_model', model_version: 'v4', model_probability: 0.12, fraud_reasons: [], shap_explanation: [{ feature: 'spending_zscore', shap_value: 0.4, effect: 'increases risk' }], feature_snapshot: { amount: 50, hour: 11, is_new_device: 0 }, policy_used: { version: 2, medium_threshold: 30, high_threshold: 70 } },
      ruleSet: { version: 7, hash: 'abc' }, historyCount: 14, origin: 'live',
    }), { createdAt: row.created_at });
    const v = (await get(t.tid)).body;
    expect(v.decision.snapshot.status).toBe('captured');
    expect(v.features.items).toEqual(expect.arrayContaining([{ name: 'amount', value: 50 }]));
    expect(v.decision.versions).toMatchObject({ model_version: 'v4', ruleset_version: 7 });
    expect(v.explanation.ml).toMatchObject({ probability: 0.12 });
    expect(v.explanation.ml.attribution.items[0]).toMatchObject({ feature: 'spending_zscore', contribution: 0.4 });
    expect(v.explanation.fallback.used).toBe(false);
  });

  test('unknown transaction is a 404', async () => {
    expect((await get(999999)).status).toBe(404);
  });

  test('viewing is audited', async () => {
    await get(subject.tid);
    const rows = await db.all("SELECT action FROM audit_logs WHERE action = 'workspace.transaction_viewed'");
    expect(rows.length).toBeGreaterThan(0);
  });
});

describe('transaction links for list pages', () => {
  test('reports alert and case membership per transaction, nothing for the rest', async () => {
    const withCase = await mkTxn(u1, { alert: true, level: 'high', severity: 'high' });
    const plain = await mkTxn(u1);
    const c = await request(app).post(`${API}/investigations`).set(A(admin)).send({ title: 'Links check', alertIds: [withCase.aid] });
    const r = (await request(app).get(`${API}/workspace/transactions/links?ids=${withCase.tid},${plain.tid}`).set(A(admin))).body.links;
    expect(r[withCase.tid]).toMatchObject({ alert: { id: withCase.aid, severity: 'high' }, case_ids: [c.body.investigation.id] });
    expect(r[plain.tid]).toEqual({ alert: null, case_ids: [] });
  });
  test('rejects malformed or oversized id lists', async () => {
    expect((await request(app).get(`${API}/workspace/transactions/links?ids=a,b`).set(A(admin))).status).toBe(400);
    expect((await request(app).get(`${API}/workspace/transactions/links?ids=${Array.from({ length: 101 }, (_, i) => i + 1).join(',')}`).set(A(admin))).status).toBe(400);
  });
});

describe('comparison', () => {
  let a; let b;
  beforeAll(async () => {
    for (let i = 1; i <= 8; i++) await mkTxn(u2, { amount: 30, daysAgo: 30 - i });
    a = await mkTxn(u2, { amount: 30, alert: true, level: 'low', score: 20 });
    b = await mkTxn(u2, { amount: 2500, alert: true, level: 'high', score: 90 });
    await db.run("UPDATE alerts SET resolved = 1, status = 'resolved', verdict = 'false_positive' WHERE id = ?", [a.aid]);
    await db.run("UPDATE alerts SET resolved = 1, status = 'resolved', verdict = 'confirmed_fraud' WHERE id = ?", [b.aid]);
  });
  const cmp = (ids) => request(app).get(`${API}/workspace/transactions/compare?ids=${ids.join(',')}`).set(A(admin));

  test('columns are labelled by recorded analyst outcome, not by model score', async () => {
    const r = (await cmp([a.tid, b.tid])).body;
    expect(r.transactions.map((t) => t.outcome)).toEqual(['false_positive', 'confirmed_fraud']);
    expect(r.transactions[1].behaviour.amount_ratio_to_median).toBeGreaterThan(50);
    expect(r.notes.join(' ')).toMatch(/not what caused/);
  });

  test('missing snapshot features are blank, not reconstructed', async () => {
    const r = (await cmp([a.tid, b.tid])).body;
    expect(r.transactions.every((t) => t.snapshot === 'not_captured')).toBe(true);
    expect(r.feature_rows).toEqual([]);
    expect(r.notes.join(' ')).toMatch(/no captured feature snapshot/);
  });

  test('validation: 2 to 4 distinct ids, existing transactions', async () => {
    expect((await cmp([a.tid])).status).toBe(400);
    expect((await cmp([a.tid, a.tid])).status).toBe(400);
    expect((await cmp([1, 2, 3, 4, 5])).status).toBe(400);
    expect((await cmp([a.tid, 987654])).status).toBe(404);
  });

  test('comparison is audited', async () => {
    await cmp([a.tid, b.tid]);
    expect((await db.all("SELECT 1 FROM audit_logs WHERE action = 'workspace.transactions_compared'")).length).toBeGreaterThan(0);
  });
});
