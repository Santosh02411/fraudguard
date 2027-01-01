/** Operational model monitoring: persistent performance history, calibration, label sufficiency, filters, configurable alerts, comparison. */
jest.mock('../../models/mlClient');
jest.mock('../../services/mlAdminClient', () => ({ listVersions: jest.fn(), getBaseline: jest.fn(), evaluateDrift: jest.fn(), getShadowStatus: jest.fn() }));
const request = require('supertest');
const app = require('../../app');
const db = require('../../config/database');
const { initSchema } = require('../../config/schema');
const ml = require('../../services/mlAdminClient');
const perf = require('../../services/modelPerformanceService');
const history = require('../../services/performanceHistoryService');

const API = '/api/v1';
const A = (t) => ({ Authorization: `Bearer ${t}` });
const DAY = 86400000;
const iso = (d) => new Date(Date.now() - d * DAY).toISOString();
let admin; let uid;

async function txn({ daysAgo = 3, score = 10, risk = 'low', category = 'food', card = 'credit', version = 'v1', method = 'ml_model', verdict, alert = false, alertHoursAgo }) {
  const { lastInsertRowid } = await db.insert(
    `INSERT INTO transactions (user_id, amount, merchant, category, location, card_type, fraud_score, risk_level, model_version, scoring_method, status, created_at, is_synthetic)
     VALUES (?, 50, 'M', ?, 'NY', ?, ?, ?, ?, ?, 'completed', ?, 0)`, [uid, category, card, score, risk, version, method, iso(daysAgo)]);
  if (alert || verdict) {
    const at = alertHoursAgo !== undefined ? new Date(Date.now() - alertHoursAgo * 3600000).toISOString() : iso(daysAgo);
    await db.insert('INSERT INTO alerts (transaction_id, user_id, message, risk_level, status, created_at, resolved, verdict) VALUES (?, ?, \'x\', ?, ?, ?, ?, ?)',
      [lastInsertRowid, uid, risk, verdict ? 'resolved' : 'open', at, verdict ? 1 : 0, verdict || null]);
  }
  return lastInsertRowid;
}
const reset = async () => { await db.exec('DELETE FROM alerts'); await db.exec('DELETE FROM transactions'); await db.exec('DELETE FROM model_performance_history'); await db.exec('DELETE FROM model_inference_log'); await db.exec('DELETE FROM model_health_events'); };
const setSettings = (patch) => request(app).put(`${API}/model-monitoring/settings`).set(A(admin)).send({ ...patch, note: 'Test configuration change' });

beforeAll(async () => {
  await initSchema();
  admin = (await request(app).post(`${API}/auth/login`).send({ username: 'admin', password: 'admin123' })).body.accessToken;
  await request(app).post(`${API}/auth/register`).send({ username: 'mo_user', email: 'mo@example.com', password: 'Str0ng!Passw0rd1' });
  uid = (await db.get("SELECT id FROM users WHERE username='mo_user'")).id;
});
beforeEach(async () => {
  jest.clearAllMocks();
  await reset();
  ml.listVersions.mockResolvedValue({ active: 'v1' });
  ml.getBaseline.mockResolvedValue({ score: { hist: [0.5, 0.3, 0.1, 0.05, 0.05], hist_edges: [0, 10, 25, 50, 75, 100.0001] } });
  ml.evaluateDrift.mockResolvedValue({ status: 'stable', n_samples: 1, feature_psi: {}, score_drift: { baseline_mean_score: 8, live_mean_score: 8 }, unseen_category_rows: {} });
  ml.getShadowStatus.mockResolvedValue({ active: false });
});

describe('label sufficiency and calibration (pure)', () => {
  const items = (spec) => spec.flatMap(([cls, score, n]) => Array.from({ length: n }, () => ({ cls, score, version: 'v1', scoring_method: 'ml_model' })));

  test('too few reviewed alerts: calibration and headline metrics are "insufficient", never numbers', () => {
    const cal = perf.calibrationFor(items([['TP', 90, 5], ['FP', 60, 5]]));
    expect(cal.status).toBe('insufficient');
    expect(cal.brier).toBeUndefined();
    const m = { reviewed: 10, confirmed_fraud: 5, false_positives: 5, missed_candidates: 0, presumed_legitimate: 0, pr_auc_reviewed_only: 0.7 };
    const a = perf.availabilityFor(m, 20);
    expect(a.precision).toMatchObject({ available: false, have: 10, need: 20 });
    expect(a.pr_auc.available).toBe(false);
  });

  test('with enough reviewed alerts calibration is computed from model-scored cases only', () => {
    const base = items([['TP', 90, 18], ['FP', 90, 2], ['TP', 30, 3], ['FP', 30, 17]]);
    const noise = [{ cls: 'TP', score: 5, version: 'rule_engine', scoring_method: 'rule_engine_fallback' }, { cls: 'FP', score: 99, version: 'v1', scoring_method: 'hard_rule_override' }];
    const cal = perf.calibrationFor([...base, ...noise]);
    expect(cal.status).toBe('ok');
    expect(cal.n).toBe(40);                              // fallback and hard-rule rows are excluded
    const top = cal.bins.find((b) => b.range === '75-100');
    expect(top).toMatchObject({ n: 20, mean_predicted: 0.9, observed_fraud_rate: 0.9 });
    expect(cal.ece).toBeLessThan(0.1);
    expect(cal.brier).toBeGreaterThan(0);
    expect(cal.caveat).toMatch(/flagged/);
  });

  test('one-sided outcomes cannot be calibrated', () => {
    expect(perf.calibrationFor(items([['TP', 90, 40]])).status).toBe('insufficient');
  });
});

describe('GET /admin/model-performance filters and evidence split', () => {
  beforeEach(async () => {
    for (let i = 0; i < 6; i += 1) await txn({ daysAgo: 2, score: 85, risk: 'high', category: 'crypto', card: 'prepaid', verdict: i < 4 ? 'confirmed_fraud' : 'false_positive' });
    for (let i = 0; i < 6; i += 1) await txn({ daysAgo: 20, score: 20, risk: 'medium', category: 'food', version: 'v0', alert: true, verdict: 'false_positive' });
    for (let i = 0; i < 5; i += 1) await txn({ daysAgo: 1, score: 5, risk: 'low', category: 'food' });
    await txn({ daysAgo: 1, score: 50, risk: 'medium', method: 'rule_engine_fallback', version: null });
  });
  const get = (q) => request(app).get(`${API}/admin/model-performance?${q}`).set(A(admin));

  test('immediate and delayed evidence are separate; thin labels are flagged as insufficient', async () => {
    const r = (await get('days=90')).body;
    expect(r.immediate).toMatchObject({ prediction_volume: 18, rule_engine_fallbacks: 1 });
    expect(r.immediate.note).toMatch(/not whether it was right/);
    expect(r.delayed.label_status).toBe('insufficient');     // 12 reviewed < default floor of 20
    expect(r.overall.availability.precision).toMatchObject({ available: false, need: 20 });
    expect(r.calibration.status).toBe('insufficient');
  });

  test('segment filters narrow every figure to that segment', async () => {
    const byVersion = (await get('days=90&version=v1')).body;
    expect(byVersion.overall.transactions).toBe(11);
    expect(byVersion.overall.reviewed).toBe(6);
    const crypto = (await get('days=90&category=crypto&card_type=prepaid&risk_level=high')).body;
    expect(crypto.overall).toMatchObject({ transactions: 6, confirmed_fraud: 4, false_positives: 2 });
    expect(crypto.filters).toMatchObject({ category: 'crypto', risk_level: 'high', card_type: 'prepaid' });
    expect(crypto.filter_options.versions).toEqual(expect.arrayContaining(['v0', 'v1']));
  });

  test('an explicit date range replaces the day window', async () => {
    const from = iso(10).slice(0, 10); const to = new Date().toISOString().slice(0, 10);
    const r = (await get(`from=${from}&to=${to}`)).body;
    expect(r.overall.transactions).toBe(12);                 // the 6 alerts from 20 days ago fall outside
    expect(r.window.from.slice(0, 10)).toBe(from);
  });

  test('bad filters are rejected', async () => {
    expect((await get('risk_level=extreme')).status).toBe(400);
    expect((await get('from=yesterday')).status).toBe(400);
    expect((await get('from=2026-05-02&to=2026-05-01')).status).toBe(400);
  });
});

describe('persistent performance history', () => {
  test('each run appends rows that survive and report the label floor honestly', async () => {
    for (let i = 0; i < 3; i += 1) await txn({ daysAgo: 2, score: 85, risk: 'high', verdict: 'confirmed_fraud' });
    const first = await history.record({ now: new Date(), minReviewed: 20, activeVersion: 'v1' });
    expect(first.errors).toEqual([]);
    expect(first.rows).toBeGreaterThan(0);
    let rows = await history.history({ version: 'v1', window: '30d' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reviewed: 3, confirmed_fraud: 3, labels_sufficient: false, precision: null, recall_estimate: null, pr_auc_reviewed_only: null });

    for (let i = 0; i < 20; i += 1) await txn({ daysAgo: 2, score: 85, risk: 'high', verdict: i < 15 ? 'confirmed_fraud' : 'false_positive' });
    await history.record({ now: new Date(Date.now() + 1000), minReviewed: 20, activeVersion: 'v1' });
    rows = await history.history({ version: 'v1', window: '30d' });
    expect(rows).toHaveLength(2);                            // append-only: the earlier row is untouched
    expect(rows[0].precision).toBeNull();
    expect(rows[1]).toMatchObject({ labels_sufficient: true, reviewed: 23, prediction_volume: 23 });
    expect(rows[1].precision).toBeCloseTo(18 / 23, 3);
  });

  test('a monitoring run writes history, the endpoint is admin-only and filterable', async () => {
    await txn({ daysAgo: 1, score: 10 });
    const run = (await request(app).post(`${API}/model-monitoring/run`).set(A(admin))).body;
    expect(run.history_rows).toBeGreaterThan(0);
    const tok = (await request(app).post(`${API}/auth/login`).send({ username: 'mo_user', password: 'Str0ng!Passw0rd1' })).body.accessToken;
    expect((await request(app).get(`${API}/model-monitoring/performance-history`).set(A(tok))).status).toBe(403);
    const r = await request(app).get(`${API}/model-monitoring/performance-history?window=7d&version=v1`).set(A(admin));
    expect(r.status).toBe(200);
    expect(r.body.history.length).toBeGreaterThan(0);
    expect(r.body.interpretation).toMatch(/AT THAT RUN/);
    expect((await request(app).get(`${API}/model-monitoring/performance-history?window=1y`).set(A(admin))).status).toBe(400);
  });
});

describe('configurable operational alerts', () => {
  const logRows = (n, { outcome = 'ok', latency = 40 } = {}) => Promise.all(Array.from({ length: n }, (_, i) => db.run(
    `INSERT INTO model_inference_log (transaction_id, created_at, model_version, outcome, latency_ms, score, features, missing, unseen, seg_category, seg_amount_band, seg_card_type, seg_device)
     VALUES (NULL, ?, ?, ?, ?, ?, '{}', '[]', '{}', 'food', '0_50', 'credit', 'known_device')`,
    [new Date(Date.now() - 60000 - i).toISOString(), outcome === 'ok' ? 'v1' : null, outcome, latency, outcome === 'ok' ? 10 : null])));
  const open = async () => (await request(app).get(`${API}/model-monitoring/alerts`).set(A(admin))).body.alerts;
  const run = async () => (await request(app).post(`${API}/model-monitoring/run`).set(A(admin))).body;

  beforeAll(async () => { await setSettings({ min_samples_overall: 20, min_samples_segment: 12 }); });
  afterEach(async () => { await setSettings({ alerts_enabled: { latency: true, inference_failures: true, review_backlog: true, precision_floor: true }, precision_floor: 0, review_backlog_warn: 25, review_backlog_critical: 100, latency_p95_warn_ms: 250, latency_p95_critical_ms: 1000, failure_rate_warn: 0.02, failure_rate_critical: 0.1 }); });

  test('slow scoring and inference failures open their own alerts and clear on recovery', async () => {
    await logRows(30, { latency: 2000 }); await logRows(6, { outcome: 'timeout', latency: 5000 });
    await run();
    const names = (await open()).map((a) => `${a.trigger_name}:${a.severity}`);
    expect(names).toEqual(expect.arrayContaining(['latency:critical', 'inference_failures:critical']));
    const fail = (await open()).find((a) => a.trigger_name === 'inference_failures');
    expect(fail.details.failures_by_kind).toEqual({ timeout: 6 });
    expect(fail.details.interpretation).toMatch(/rule-engine fallback/);

    await db.exec('DELETE FROM model_inference_log'); await logRows(40, { latency: 30 });
    const s = await run();
    expect(s.alerts_cleared).toBeGreaterThanOrEqual(2);
    expect((await open()).filter((a) => ['latency', 'inference_failures'].includes(a.trigger_name))).toEqual([]);
  });

  test('thresholds are configurable, and a switched-off alert type clears instead of lingering', async () => {
    await logRows(30, { latency: 600 });
    await run();
    expect((await open()).find((a) => a.trigger_name === 'latency')).toMatchObject({ severity: 'warn' });
    expect((await setSettings({ latency_p95_warn_ms: 700, latency_p95_critical_ms: 900 })).status).toBe(200);
    await run();
    expect((await open()).find((a) => a.trigger_name === 'latency')).toBeUndefined();
    await setSettings({ latency_p95_warn_ms: 100, latency_p95_critical_ms: 900 });
    await run();
    expect((await open()).find((a) => a.trigger_name === 'latency')).toBeDefined();
    await setSettings({ alerts_enabled: { latency: false } });
    await run();
    expect((await open()).find((a) => a.trigger_name === 'latency')).toBeUndefined();
  });

  test('invalid operational settings are refused', async () => {
    expect((await setSettings({ latency_p95_warn_ms: 900, latency_p95_critical_ms: 500 })).status).toBe(400);
    expect((await setSettings({ failure_rate_warn: 0.5, failure_rate_critical: 0.1 })).status).toBe(400);
    expect((await setSettings({ alerts_enabled: { latency: 'no' } })).status).toBe(400);
    expect((await setSettings({ review_backlog_warn: 50, review_backlog_critical: 10 })).status).toBe(400);
  });

  test('review backlog: flagged predictions unreviewed for over 24h', async () => {
    await setSettings({ review_backlog_warn: 3, review_backlog_critical: 10 });
    for (let i = 0; i < 4; i += 1) await txn({ daysAgo: 3, score: 80, risk: 'high', alert: true, alertHoursAgo: 48 });
    await run();
    const a = (await open()).find((x) => x.trigger_name === 'review_backlog');
    expect(a).toMatchObject({ severity: 'warn', kind: 'feedback_loop' });
    expect(a.details.value).toBe(4);
  });

  test('precision floor fires only with enough labels, and only when even the optimistic end is below it', async () => {
    await setSettings({ precision_floor: 0.6, min_reviewed_for_quality: 20 });
    for (let i = 0; i < 10; i += 1) await txn({ daysAgo: 3, score: 80, risk: 'high', verdict: i < 1 ? 'confirmed_fraud' : 'false_positive' });
    await run();
    expect((await open()).find((x) => x.trigger_name === 'precision_floor')).toBeUndefined();   // 10 labels < floor of 20
    for (let i = 0; i < 30; i += 1) await txn({ daysAgo: 3, score: 80, risk: 'high', verdict: i < 3 ? 'confirmed_fraud' : 'false_positive' });
    await run();
    expect((await open()).find((x) => x.trigger_name === 'precision_floor')).toMatchObject({ severity: 'critical' });
  });
});

describe('GET /model-monitoring/comparison', () => {
  test('no challenger: says so and invents nothing', async () => {
    const r = (await request(app).get(`${API}/model-monitoring/comparison`).set(A(admin))).body;
    expect(r).toMatchObject({ status: 'no_challenger', incumbent: 'v1', challenger: null });
  });

  test('a challenger without enough verdicts is "insufficient" with the floors and the selection-bias caveat', async () => {
    ml.getShadowStatus.mockResolvedValue({ active: true, shadow_version: 'v2', n_compared: 12 });
    const r = (await request(app).get(`${API}/model-monitoring/comparison?days=30`).set(A(admin))).body;
    expect(r).toMatchObject({ status: 'insufficient', challenger: 'v2' });
    expect(r.evaluation.caveats.join(' ')).toMatch(/biased toward the incumbent/);
    expect(r.note).toMatch(/Agreement between two models/);
    expect(r.shadow_status.n_compared).toBe(12);
  });
});
