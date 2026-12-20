/**
 * Query review for large histories (SQLite plans). The hot paths must use an index instead of scanning the whole
 * transactions table; this seeds 6,000 rows, runs ANALYZE and fails if a path regresses to a full scan.
 */
const db = require('../../config/database');
const { initSchema } = require('../../config/schema');
const transactionRepository = require('../../models/transactionRepository');

const isPg = db.dialect === 'postgres';
const maybe = isPg ? describe.skip : describe;
const plan = async (sql, params = []) => (await db.all(`EXPLAIN QUERY PLAN ${sql}`, params)).map((r) => r.detail).join(' | ');
const fullScan = (p) => /SCAN (t|transactions)( |$)/.test(p.replace(/SCAN (t|transactions) USING (COVERING )?INDEX/g, 'INDEXED'));

beforeAll(async () => {
  if (isPg) return;
  await initSchema();
  await db.run("INSERT INTO users (username, email, password, role) VALUES ('qp1', 'qp1@x.io', 'x', 'user'), ('qp2', 'qp2@x.io', 'x', 'user')");
  const now = Date.now();
  await db.transaction(async () => {
    for (let i = 0; i < 6000; i += 1) {
      const ts = new Date(now - i * 60000).toISOString().replace('T', ' ').slice(0, 19);
      // eslint-disable-next-line no-await-in-loop
      await db.run('INSERT INTO transactions (user_id, amount, merchant, category, location, card_type, device_fingerprint, ip_address, is_fraud, risk_level, status, created_at, is_synthetic) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
        [1 + (i % 2), 10 + (i % 500), `m${i % 40}`, 'food', 'New York, US', 'debit', `d${i % 300}`, `10.0.${i % 200}.1`, i % 200 === 0 ? 1 : 0, i % 200 === 0 ? 'high' : 'low', i % 997 === 0 ? 'pending_step_up' : 'completed', ts]);
    }
  });
  await db.exec('ANALYZE');
});

maybe('hot query paths use indexes', () => {
  const cases = {
    'a user\'s newest transactions': ['SELECT * FROM transactions WHERE user_id = 1 ORDER BY created_at DESC, id DESC LIMIT 20'],
    'the admin list, newest first (page query)': ['SELECT t.*, u.username FROM transactions t JOIN users u ON t.user_id = u.id WHERE 1=1 ORDER BY t.created_at DESC, t.id DESC LIMIT 20'],
    'admin list filtered by risk band': ["SELECT t.* FROM transactions t WHERE t.risk_level = 'high' ORDER BY t.created_at DESC LIMIT 20"],
    'history for scoring (recentForUser)': ['SELECT amount, merchant FROM transactions WHERE user_id = 1 ORDER BY created_at DESC LIMIT 20'],
    'a narrow created_at window': ["SELECT user_id, device_fingerprint FROM transactions WHERE created_at >= datetime('now', '-30 minutes')"],
    'pending step-up holds': ["SELECT id FROM transactions WHERE status = 'pending_step_up' ORDER BY created_at LIMIT 10"],
    'pivot by device': ["SELECT DISTINCT user_id FROM transactions WHERE device_fingerprint = 'd1'"],
    'pivot by ip': ["SELECT DISTINCT user_id FROM transactions WHERE ip_address = '10.0.1.1'"],
  };
  for (const [name, [sql]] of Object.entries(cases)) {
    test(name, async () => { const p = await plan(sql); expect({ name, plan: p, scan: fullScan(p) }).toEqual({ name, plan: p, scan: false }); });
  }

  test('dynamic blacklist (runs on every scored transaction) never scans transactions', async () => {
    const p = await plan(`SELECT t.device_fingerprint AS v FROM alerts a JOIN transactions t ON t.id = a.transaction_id WHERE a.verdict = 'confirmed_fraud' AND t.device_fingerprint IS NOT NULL
      UNION SELECT t.device_fingerprint AS v FROM transactions t WHERE t.is_fraud = 1 AND t.device_fingerprint IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.transaction_id = t.id AND a.verdict = 'false_positive')`);
    expect(fullScan(p)).toBe(false);
  });

  test('the rewritten blacklist returns the same devices and IPs as the definition says it should', async () => {
    const uid = (await db.get("SELECT id FROM users WHERE username = 'qp1'")).id;
    const mk = async (dev, ip, isFraud, verdict) => {
      const { lastInsertRowid } = await db.insert("INSERT INTO transactions (user_id, amount, merchant, category, location, card_type, device_fingerprint, ip_address, is_fraud, risk_level) VALUES (?, 5, 'm', 'food', 'New York, US', 'debit', ?, ?, ?, 'low')", [uid, dev, ip, isFraud]);
      if (verdict !== undefined) await db.run('INSERT INTO alerts (transaction_id, user_id, message, risk_level, verdict) VALUES (?, ?, ?, ?, ?)', [lastInsertRowid, uid, 'x', 'low', verdict]);
    };
    await mk('bl-confirmed', '203.0.113.1', 0, 'confirmed_fraud');   // confirmed even though scored low
    await mk('bl-scored', '203.0.113.2', 1, undefined);               // scored fraud, no alert
    await mk('bl-scored-open', '203.0.113.3', 1, null);               // scored fraud, alert open
    await mk('bl-overturned', '203.0.113.4', 1, 'false_positive');    // scored fraud but overturned
    await mk('bl-clean', '203.0.113.5', 0, undefined);
    const { devices, ips } = await transactionRepository.fraudDeviceAndIpBlacklist();
    expect([...devices].filter((d) => d.startsWith('bl-')).sort()).toEqual(['bl-confirmed', 'bl-scored', 'bl-scored-open']);
    expect([...ips].filter((i) => i.startsWith('203.0.113.')).sort()).toEqual(['203.0.113.1', '203.0.113.2', '203.0.113.3']);
  });

  test('paging and counting agree and respect filters', async () => {
    const all = await transactionRepository.allWithUsername({ page: 2, limit: 50 });
    expect(all.rows).toHaveLength(50);
    expect(all.total).toBeGreaterThanOrEqual(6000);
    const high = await transactionRepository.allWithUsername({ riskLevel: 'high', limit: 10 });
    expect(high.rows.every((r) => r.risk_level === 'high')).toBe(true);
    const uid = (await db.get("SELECT id FROM users WHERE username = 'qp1'")).id;
    const mine = await transactionRepository.forUser(uid, { limit: 5 });
    expect(mine.rows).toHaveLength(5);
    expect(mine.rows.every((r) => r.user_id === uid)).toBe(true);
    const sorted = [...mine.rows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    expect(mine.rows.map((r) => r.id)).toEqual(sorted.map((r) => r.id));
  });
});
