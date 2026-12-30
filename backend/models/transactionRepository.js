const { containsCi } = require('./sqlHelpers');
const db = require('../config/database');

function parseRow(t) {
  if (!t) return t;
  return {
    ...t,
    fraud_reasons: JSON.parse(t.fraud_reasons || '[]'),
    shap_explanation: JSON.parse(t.shap_explanation || '[]'),
    hard_flag_triggered: t.hard_flag_triggered ? JSON.parse(t.hard_flag_triggered) : null,
  };
}

/**
 * Builds the shared WHERE clause + params for the filter fields both
 * forUser and allWithUsername accept — the "ops tool" filter bar
 * (merchant, category, risk level, amount range, date range). See
 * alertRepository.buildFilterClause for the same pattern on alerts.
 */
function buildFilterClause(filters, baseConditions, baseParams, alias = '') {
  const col = (name) => (alias ? `${alias}.${name}` : name);
  const conditions = [...baseConditions];
  const params = [...baseParams];

  if (filters.merchant) {
    const m = containsCi(col('merchant'), filters.merchant);
    conditions.push(m.sql);
    params.push(m.param);
  }
  if (filters.category) {
    conditions.push(`${col('category')} = ?`);
    params.push(filters.category);
  }
  if (filters.riskLevel) {
    conditions.push(`${col('risk_level')} = ?`);
    params.push(filters.riskLevel);
  }
  if (filters.dateFrom) {
    conditions.push(`${col('created_at')} >= ?`);
    params.push(filters.dateFrom);
  }
  if (filters.dateTo) {
    conditions.push(`${col('created_at')} <= ?`);
    params.push(filters.dateTo);
  }
  if (filters.amountMin !== undefined) {
    conditions.push(`${col('amount')} >= ?`);
    params.push(filters.amountMin);
  }
  if (filters.amountMax !== undefined) {
    conditions.push(`${col('amount')} <= ?`);
    params.push(filters.amountMax);
  }

  return { where: conditions.join(' AND '), params };
}

// Page + count are two queries on purpose. `COUNT(*) OVER()` forces the database to materialise and sort EVERY
// matching row just to return one page; with an index on created_at the page query can stop after LIMIT rows,
// and the count is a cheap index-only count.
async function forUser(userId, { page = 1, limit = 100, ...filters } = {}) {
  const offset = (page - 1) * limit;
  const { where, params } = buildFilterClause(filters, ['user_id = ?'], [userId]);
  const [rows, count] = await Promise.all([
    db.all(`SELECT * FROM transactions WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    db.get(`SELECT COUNT(*) AS total FROM transactions WHERE ${where}`, params),
  ]);
  return { rows: rows.map(parseRow), total: Number(count.total) };
}

async function allWithUsername({ page = 1, limit = 100, ...filters } = {}) {
  const offset = (page - 1) * limit;
  const { where, params } = buildFilterClause(filters, ['1=1'], [], 't');
  const [rows, count] = await Promise.all([
    db.all(`SELECT t.*, u.username FROM transactions t JOIN users u ON t.user_id = u.id WHERE ${where} ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    db.get(`SELECT COUNT(*) AS total FROM transactions t WHERE ${where}`, params),
  ]);
  return { rows: rows.map(parseRow), total: Number(count.total) };
}

/**
 * Recent transactions for one user, used by the fraud engine to derive
 * velocity/spending-deviation/geo-distance/device-novelty features.
 * Optionally scoped to before a given timestamp (used by the demo data
 * seeder to backdate history correctly).
 */
async function recentForUser(userId, { before, limit = 20 } = {}) {
  if (before) {
    return db.all(
      `SELECT amount, merchant, location, device_fingerprint, ip_address, created_at
       FROM transactions WHERE user_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?`,
      [userId, before, limit]
    );
  }
  return db.all(
    `SELECT amount, merchant, location, device_fingerprint, ip_address, created_at
     FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    [userId, limit]
  );
}

/**
 * Devices/IPs that belong on the hard-rule dynamic blacklist — this is
 * where the analyst feedback loop actually closes (see
 * docs/METHODOLOGY.md and the alerts.resolve verdict). A device/IP is
 * blacklisted when either:
 *   - an analyst has explicitly confirmed a transaction on it as fraud
 *     (`alerts.verdict = 'confirmed_fraud'`), regardless of what the
 *     model originally scored it — this catches medium-risk transactions
 *     a human later confirmed as fraud, not just ones the model already
 *     flagged high; or
 *   - the transaction was scored `is_fraud = 1` and hasn't been
 *     overridden by an analyst marking it a false positive.
 * The second clause is deliberately excluded once `verdict =
 * 'false_positive'` — without that exclusion, a device/IP that
 * triggered one incorrect high-risk score would stay permanently
 * blacklisted even after a human confirms it wasn't actually fraud,
 * which is exactly the "feedback loop doesn't close" gap this fixes.
 */
async function fraudDeviceAndIpBlacklist({ before } = {}) {
  // Runs on EVERY scored transaction, so it must not scan the table. Two selective branches instead of one OR over a
  // LEFT JOIN: (1) analyst-confirmed fraud, found through the partial index on alerts.verdict; (2) scored fraud
  // (partial index on is_fraud = 1) that no analyst has overturned. UNION de-duplicates. Same result as the old query.
  const bt = before ? 'AND t.created_at < ?' : '';
  const branch = (col) => `
    SELECT t.${col} AS v FROM alerts a JOIN transactions t ON t.id = a.transaction_id
     WHERE a.verdict = 'confirmed_fraud' AND t.${col} IS NOT NULL ${bt}
    UNION
    SELECT t.${col} AS v FROM transactions t
     WHERE t.is_fraud = 1 AND t.${col} IS NOT NULL ${bt}
       AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.transaction_id = t.id AND a.verdict = 'false_positive')`;
  const params = before ? [before, before] : [];
  const [devices, ips] = await Promise.all([db.all(branch('device_fingerprint'), params), db.all(branch('ip_address'), params)]);
  return { devices: new Set(devices.map((r) => r.v)), ips: new Set(ips.map((r) => r.v)) };
}

/**
 * Inserts one transaction. `created_at` is optional — omit for real-time
 * transactions (the DB's default timestamp applies) or pass an ISO
 * string to backdate a transaction when seeding historical demo data.
 */
async function insert(txn) {
  const cols = [
    'user_id', 'amount', 'merchant', 'category', 'location', 'card_type',
    'device_fingerprint', 'ip_address',
    'is_fraud', 'fraud_score', 'risk_level', 'fraud_reasons',
    'scoring_method', 'model_version', 'hard_flag_triggered', 'shap_explanation',
    'model_probability', 'policy_version', 'ml_latency_ms', 'is_synthetic',
    'status',
    'verification_action', 'verification_mode', 'verification_policy_version', 'verification_enforced', 'verification_note',
    'geo_velocity_status', 'geo_distance_km', 'geo_required_kmh',
  ];
  const values = [
    txn.user_id, txn.amount, txn.merchant, txn.category, txn.location, txn.card_type,
    txn.device_fingerprint || null, txn.ip_address || null,
    txn.is_fraud, txn.fraud_score, txn.risk_level, JSON.stringify(txn.fraud_reasons || []),
    txn.scoring_method || 'rule_engine', txn.model_version || null,
    txn.hard_flag_triggered ? JSON.stringify(txn.hard_flag_triggered) : null,
    JSON.stringify(txn.shap_explanation || []),
    txn.model_probability ?? null, txn.policy_version ?? null, txn.ml_latency_ms ?? null, txn.is_synthetic ? 1 : 0,
    txn.status || 'completed',
    txn.verification_action ?? null, txn.verification_mode ?? null, txn.verification_policy_version ?? null,
    txn.verification_enforced === undefined || txn.verification_enforced === null ? null : (txn.verification_enforced ? 1 : 0), txn.verification_note ?? null,
    txn.geo_velocity_status ?? null, txn.geo_distance_km ?? null, txn.geo_required_kmh ?? null,
  ];
  if (txn.created_at) {
    cols.push('created_at');
    values.push(txn.created_at);
  }
  const placeholders = cols.map(() => '?').join(', ');
  return db.insert(`INSERT INTO transactions (${cols.join(', ')}) VALUES (${placeholders})`, values);
}

async function findById(id) {
  return parseRow(await db.get('SELECT * FROM transactions WHERE id = ?', [id]));
}

/**
 * Caches the generated plain-language explanation (feature: LLM-generated
 * explanations — see services/explanationService.js) so the same alert
 * never regenerates it — or re-bills an LLM call for it — on a second
 * view.
 */
async function savePlainLanguageExplanation(id, text) {
  return db.run('UPDATE transactions SET plain_language_explanation = ? WHERE id = ?', [text, id]);
}

/**
 * Used by the step-up auth flow (feature: step-up authentication — see
 * routes/transactions.js) to move a transaction out of
 * 'pending_step_up' once the challenge is resolved ('completed' on
 * success, 'blocked' on failure).
 */
async function updateStatus(id, status, { onlyFrom } = {}) {
  // `onlyFrom` makes this a compare-and-set: it applies only while the
  // transaction is still in that status (changes === 0 otherwise).
  if (onlyFrom) {
    return db.run('UPDATE transactions SET status = ? WHERE id = ? AND status = ?', [status, id, onlyFrom]);
  }
  return db.run('UPDATE transactions SET status = ? WHERE id = ?', [status, id]);
}

async function statsForUser(userId) {
  return db.get(`
    SELECT COUNT(*) as total, COALESCE(SUM(is_fraud), 0) as fraud_count,
      COALESCE(SUM(amount), 0) as total_amount, COALESCE(AVG(fraud_score), 0) as avg_fraud_score
    FROM transactions WHERE user_id = ?
  `, [userId]);
}

async function statsGlobal() {
  return db.get(`
    SELECT COUNT(*) as total, COALESCE(SUM(is_fraud), 0) as fraud_count,
      COALESCE(SUM(amount), 0) as total_amount, COALESCE(AVG(fraud_score), 0) as avg_fraud_score
    FROM transactions
  `);
}

async function adminSummary() {
  return db.get(`
    SELECT COUNT(*) as total, COALESCE(SUM(is_fraud), 0) as fraud_count FROM transactions
  `);
}

module.exports = {
  forUser, allWithUsername, recentForUser, fraudDeviceAndIpBlacklist,
  insert, findById, savePlainLanguageExplanation, updateStatus, statsForUser, statsGlobal, adminSummary, parseRow,
};
