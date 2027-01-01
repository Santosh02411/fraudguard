jest.mock('../../models/mlClient');
const request = require('supertest');
const app = require('../../app');
const db = require('../../config/database');
const { initSchema } = require('../../config/schema');
const rel = require('../../services/relationshipService');
const explorer = require('../../services/relationshipExplorer');

const API = '/api/v1';
let admin; let userTok; let n = 0;
const A = (t) => ({ Authorization: `Bearer ${t}` });
const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString();

async function mkUser() {
  n += 1;
  return Number((await db.insert("INSERT INTO users (username, email, password, role, created_at) VALUES (?, ?, 'x', 'user', ?)", [`rx_u${n}`, `rx_u${n}@example.com`, new Date().toISOString()])).lastInsertRowid);
}
async function mkTxn(userId, { ip, device, merchant = 'Shop', amount = 50, at = daysAgo(1), risk = 'low', alert, verdict } = {}) {
  const tid = Number((await db.insert(
    `INSERT INTO transactions (user_id, amount, merchant, category, location, card_type, device_fingerprint, ip_address, fraud_score, risk_level, status, created_at, is_synthetic)
     VALUES (?, ?, ?, 'food', 'NY', 'credit', ?, ?, 40, ?, 'completed', ?, 0)`, [userId, amount, merchant, device || null, ip || null, risk, at])).lastInsertRowid);
  let alertId = null;
  if (alert || verdict) alertId = Number((await db.insert("INSERT INTO alerts (transaction_id, user_id, message, risk_level, severity, status, created_at, resolved, verdict) VALUES (?, ?, 'x', 'high', 'high', ?, ?, ?, ?)", [tid, userId, verdict ? 'resolved' : 'open', at, verdict ? 1 : 0, verdict || null])).lastInsertRowid);
  return { tid, alertId };
}
const mkCase = async (title, txnIds = [], status = 'open') => {
  const id = Number((await db.insert("INSERT INTO investigations (title, status, priority, created_by, created_at, updated_at) VALUES (?, ?, 'medium', 1, ?, ?)", [title, status, daysAgo(1), daysAgo(1)])).lastInsertRowid);
  for (const t of txnIds) await db.insert("INSERT INTO investigation_items (investigation_id, item_type, item_id, added_by, added_at) VALUES (?, 'transaction', ?, 1, ?)", [id, t, daysAgo(1)]);
  return id;
};
const get = (p) => request(app).get(`${API}${p}`).set(A(admin));

beforeAll(async () => {
  await initSchema();
  rel.invalidate();
  admin = (await request(app).post(`${API}/auth/login`).send({ username: 'admin', password: 'admin123' })).body.accessToken;
  await request(app).post(`${API}/auth/register`).send({ username: 'rx_cust', email: 'rx_cust@example.com', password: 'Str0ng!Passw0rd1' });
  userTok = (await request(app).post(`${API}/auth/login`).send({ username: 'rx_cust', password: 'Str0ng!Passw0rd1' })).body.accessToken;
});
beforeEach(() => rel.invalidate());

describe('explorer graph content', () => {
  test('includes suspicious transactions, merchants and cases, and links them', async () => {
    const a = await mkUser(); const b = await mkUser();
    const t1 = await mkTxn(a, { ip: '198.51.100.21', device: 'dev-x-a', merchant: 'RareShop', risk: 'high', alert: true });
    await mkTxn(b, { ip: '198.51.100.21', device: 'dev-x-b', merchant: 'RareShop' });
    const c = await mkCase('rx case', [t1.tid]);
    const g = await explorer.explore({ userId: a });
    const types = new Set(g.nodes.map((x) => x.type));
    ['account', 'transaction', 'merchant', 'case', 'ip', 'device'].forEach((t) => expect(types).toContain(t));
    const txn = g.nodes.find((x) => x.id === `t${t1.tid}`);
    expect(txn).toMatchObject({ risk_level: 'high', alert_id: t1.alertId });
    expect(g.edges).toEqual(expect.arrayContaining([expect.objectContaining({ from: `k${c}`, to: `t${t1.tid}`, type: 'contains' }), expect.objectContaining({ from: `k${c}`, to: `u${a}`, type: 'investigated_in' })]));
  });

  test('confirmed fraud is separate from suspected: a confirmed neighbour does not confirm the seed', async () => {
    const a = await mkUser(); const b = await mkUser();
    await mkTxn(a, { ip: '198.51.100.31', device: 'dev-y' }); await mkTxn(b, { ip: '198.51.100.31', device: 'dev-y' });
    const bad = await mkTxn(b, { risk: 'high', verdict: 'confirmed_fraud' });
    rel.invalidate();
    const g = await explorer.explore({ userId: a });
    expect(g.nodes.find((x) => x.id === `u${a}`).confirmed_fraud).toBe(false);
    expect(g.nodes.find((x) => x.id === `u${b}`).confirmed_fraud).toBe(true);
    const link = g.edges.find((e) => e.type === 'strong_link');
    expect(link.standing).toBe('near_confirmed');
    expect(g.edges.find((e) => e.from === `t${bad.tid}` && e.type === 'made_by').standing).toBe('confirmed');
    expect(g.cautions.join(' ')).toMatch(/not a finding|not proof/i);
  });

  test('a single shared IP is a lead, never a suspected or confirmed link', async () => {
    const a = await mkUser(); const b = await mkUser();
    await mkTxn(a, { ip: '198.51.100.41', device: 'dev-z-a' }); await mkTxn(b, { ip: '198.51.100.41', device: 'dev-z-b' });
    const g = await explorer.explore({ userId: a });
    expect(g.edges.filter((e) => e.type === 'weak_lead').every((e) => e.standing === 'lead')).toBe(true);
    expect(g.edges.some((e) => e.standing === 'suspected' || e.standing === 'near_confirmed')).toBe(false);
  });

  test('popular merchants and hub identifiers are flagged and cannot be expanded to unrelated accounts', async () => {
    const users = []; for (let i = 0; i < 8; i++) users.push(await mkUser());
    for (const u of users) await mkTxn(u, { ip: '203.0.113.150', device: `dev-hub-${u}`, merchant: 'MegaMart' });
    const g = await explorer.explore({ userId: users[0] });
    expect(g.nodes.find((x) => x.id === 'm:MegaMart')).toMatchObject({ common: true });
    expect(g.nodes.filter((x) => x.type === 'account')).toHaveLength(1);
    for (const id of ['i:203.0.113.150', 'm:MegaMart']) {
      const e = await explorer.explore({ nodeId: id });
      expect(e.nodes).toHaveLength(1); expect(e.edges).toHaveLength(0);
      const d = await explorer.nodeDetails(id);
      expect(d.common).toBe(true); expect(d.account_list).toEqual([]);
    }
  });
});

describe('filters', () => {
  let a; let b; let tOld; let tNew;
  beforeAll(async () => {
    a = await mkUser(); b = await mkUser();
    tOld = await mkTxn(a, { ip: '198.51.100.51', device: 'dev-f-a', at: daysAgo(20), risk: 'high' });
    tNew = await mkTxn(a, { ip: '198.51.100.52', device: 'dev-f-a', at: daysAgo(1), risk: 'low' });
    await mkTxn(b, { ip: '198.51.100.51', device: 'dev-f-b', at: daysAgo(20), risk: 'low' });
    rel.invalidate();
  });
  test('relationship type filter keeps only chosen edge types', async () => {
    const g = await explorer.explore({ userId: a, filters: { relTypes: 'uses,made_by' } });
    expect(new Set(g.edges.map((e) => e.type))).toEqual(new Set(['uses', 'made_by'].filter((t) => g.edges.some((e) => e.type === t))));
    expect(g.edges.every((e) => ['uses', 'made_by'].includes(e.type))).toBe(true);
  });
  test('node type filter hides merchants and transactions but always keeps accounts and the seed', async () => {
    const g = await explorer.explore({ userId: a, filters: { types: 'ip,device' } });
    expect(g.nodes.some((x) => x.type === 'merchant' || x.type === 'transaction')).toBe(false);
    expect(g.nodes.find((x) => x.id === `u${a}`)).toBeTruthy();
    expect(g.hidden.by_type).toBeGreaterThan(0);
  });
  test('time range removes identifier use and transactions outside the range', async () => {
    const recent = await explorer.explore({ userId: a, filters: { from: daysAgo(5).slice(0, 10) } });
    expect(recent.nodes.some((x) => x.id === `t${tOld.tid}`)).toBe(false);
    expect(recent.nodes.some((x) => x.id === 'i:198.51.100.51')).toBe(false); // only used 20 days ago
    expect(recent.nodes.some((x) => x.id === 'i:198.51.100.52')).toBe(true);
    expect(recent.nodes.some((x) => x.id === `u${b}`)).toBe(false);          // reachable only through the old IP
    const old = await explorer.explore({ userId: a, filters: { to: daysAgo(10).slice(0, 10) } });
    expect(old.nodes.some((x) => x.id === `t${tOld.tid}`)).toBe(true);
    expect(old.nodes.some((x) => x.id === `t${tNew.tid}`)).toBe(false);
  });
  test('minimum risk drops lower-risk neighbours but never the seed', async () => {
    const g = await explorer.explore({ userId: b, filters: { minRisk: 'high' } });
    expect(g.nodes.find((x) => x.id === `u${b}`)).toBeTruthy();
    expect(g.nodes.some((x) => x.id === `u${a}`)).toBe(true); // a has a high-risk transaction in range
    const g2 = await explorer.explore({ userId: a, filters: { minRisk: 'high', from: daysAgo(5).slice(0, 10) } });
    expect(g2.nodes.find((x) => x.id === `u${a}`)).toBeTruthy();
  });
  test('investigation status filter', async () => {
    const x = await mkUser(); const y = await mkUser();
    const tx = await mkTxn(x, { ip: '198.51.100.61', device: 'dev-s-x' }); const ty = await mkTxn(y, { ip: '198.51.100.61', device: 'dev-s-y' });
    await mkCase('open one', [ty.tid], 'open'); await mkCase('closed one', [tx.tid], 'closed');
    rel.invalidate();
    const closed = await explorer.explore({ userId: x, filters: { caseStatus: 'closed' } });
    expect(closed.nodes.filter((k) => k.type === 'case').every((k) => k.status === 'closed')).toBe(true);
    expect(closed.nodes.some((k) => k.id === `u${y}`)).toBe(false);
    const none = await explorer.explore({ userId: x, filters: { caseStatus: 'none' } });
    expect(none.nodes.some((k) => k.type === 'case')).toBe(false);
  });
  test('garbage filter values are ignored by the service and rejected by the API', async () => {
    expect(explorer.parseFilters({ types: 'account,evil', minRisk: 'critical', caseStatus: 'x' })).toMatchObject({ types: ['account'], minRisk: null, caseStatus: null });
    expect((await get(`/relationships/graph?userId=${a}&minRisk=critical`)).status).toBe(400);
    expect((await get(`/relationships/graph?userId=${a}&from=yesterday`)).status).toBe(400);
  });
});

describe('expansion and details', () => {
  test('expands from an identifier, an account and a case', async () => {
    const a = await mkUser(); const b = await mkUser();
    const ta = await mkTxn(a, { ip: '198.51.100.71', device: 'dev-e-a', risk: 'medium' }); await mkTxn(b, { ip: '198.51.100.71', device: 'dev-e-b' });
    const c = await mkCase('exp', [ta.tid]);
    rel.invalidate();
    const ip = await explorer.explore({ nodeId: 'i:198.51.100.71' });
    expect(ip.nodes.filter((x) => x.type === 'account').map((x) => x.user_id).sort()).toEqual([a, b].sort());
    const acc = await explorer.explore({ nodeId: `u${b}` });
    expect(acc.nodes.find((x) => x.id === `u${b}`).seed).toBe(true);
    const cs = await explorer.explore({ nodeId: `k${c}` });
    expect(cs.nodes.some((x) => x.id === `u${a}`)).toBe(true);
    expect(await explorer.explore({ nodeId: 'k99999999' })).toBeNull();
    expect(await explorer.explore({ nodeId: 'i:9.9.9.9' })).toBeNull();
  });

  test('details carry evidence and never include emails or raw device ids', async () => {
    const a = await mkUser(); const b = await mkUser();
    await mkTxn(a, { ip: '198.51.100.81', device: 'dev-d-secret-a' }); await mkTxn(b, { ip: '198.51.100.81', device: 'dev-d-secret-a' });
    rel.invalidate();
    const d = await explorer.nodeDetails(`u${a}`);
    expect(d.links[0]).toMatchObject({ username: expect.any(String), strong: true });
    const text = JSON.stringify(d) + JSON.stringify(await explorer.nodeDetails('d:dev-d-secret-a')) + JSON.stringify(await explorer.explore({ userId: a }));
    expect(text).not.toMatch(/@example\.com/); expect(text).not.toMatch(/password/i);
    expect(JSON.stringify(d)).not.toContain('dev-d-secret-a');
    expect(d.caveats.join(' ')).toMatch(/review priorities/);
    const dev = await explorer.nodeDetails('d:dev-d-secret-a');
    expect(dev.caveats.join(' ')).toMatch(/user agent/);
  });
});

describe('API', () => {
  test('admin-only, validated, audited', async () => {
    const a = await mkUser(); await mkTxn(a, { ip: '198.51.100.91', risk: 'medium' });
    expect((await request(app).get(`${API}/relationships/node?id=u${a}`)).status).toBe(401);
    expect((await request(app).get(`${API}/relationships/node?id=u${a}`).set(A(userTok))).status).toBe(403);
    expect((await request(app).get(`${API}/relationships/graph?nodeId=u${a}`).set(A(userTok))).status).toBe(403);
    expect((await get(`/relationships/graph?nodeId=${encodeURIComponent("u1'; DROP TABLE users;--")}`)).status).toBe(400);
    expect((await get('/relationships/node?id=zzz')).status).toBe(400);
    expect((await get('/relationships/node?id=u99999999')).status).toBe(404);
    expect((await get(`/relationships/graph?userId=${a}&nodeId=u${a}`)).status).toBe(400);
    const ok = await get(`/relationships/graph?nodeId=u${a}&types=ip,transaction&minRisk=low`);
    expect(ok.status).toBe(200); expect(ok.body.applied_filters).toMatchObject({ types: ['ip', 'transaction'], minRisk: 'low' });
    expect((await get(`/relationships/node?id=u${a}`)).status).toBe(200);
    for (let i = 0; i < 20 && !(await db.get("SELECT id FROM audit_logs WHERE action = 'relationships.node_view'")); i++) await new Promise((r) => setTimeout(r, 50));
    expect(await db.get("SELECT id FROM audit_logs WHERE action = 'relationships.node_view'")).toBeTruthy();
  });
  test('a transaction identifier lookup cannot be used to read unrelated accounts via merchant or ip names with SQL characters', async () => {
    const r = await get(`/relationships/node?id=${encodeURIComponent("m:' OR 1=1 --")}`);
    expect(r.status).toBe(404);
  });
});
