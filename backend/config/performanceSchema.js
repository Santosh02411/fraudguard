/**
 * Index review for large histories. Each index exists for a named query path (see tests/integration/queryPlans.test.js,
 * which fails if one of these paths falls back to a full table scan). All are IF NOT EXISTS, so existing databases pick
 * them up on the next start.
 */
const db = require('./database');

const INDEXES = [
  // newest-first paging of the admin transaction list and any created_at window (relationships, monitoring, profiles)
  'CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at DESC)',
  // risk-band filter in the list/analytics
  'CREATE INDEX IF NOT EXISTS idx_transactions_risk_created ON transactions(risk_level, created_at DESC)',
  // step-up holds / verification sweeps
  'CREATE INDEX IF NOT EXISTS idx_transactions_status_created ON transactions(status, created_at)',
  // investigation pivots by shared identifier
  'CREATE INDEX IF NOT EXISTS idx_transactions_device ON transactions(device_fingerprint) WHERE device_fingerprint IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS idx_transactions_ip ON transactions(ip_address) WHERE ip_address IS NOT NULL',
  // dynamic blacklist + label import + performance reports read analyst verdicts
  'CREATE INDEX IF NOT EXISTS idx_alerts_verdict ON alerts(verdict) WHERE verdict IS NOT NULL',
  // outcome/decision joins and per-user alert lists by status
  'CREATE INDEX IF NOT EXISTS idx_alerts_resolved_by ON alerts(resolved_by) WHERE resolved_by IS NOT NULL',
];

async function initPerformanceSchema() {
  for (const sql of INDEXES) await db.exec(sql); // eslint-disable-line no-await-in-loop
  if (db.dialect !== 'postgres') await db.exec('PRAGMA optimize');
}
module.exports = { initPerformanceSchema, INDEXES };
