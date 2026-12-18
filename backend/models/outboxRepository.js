/**
 * Webhook outbox. enqueue() uses the AMBIENT database transaction (db.transaction), so the event row commits or rolls
 * back together with the business change that produced it: there is never an event for a change that did not happen,
 * and never a committed change whose event was lost to a crash between commit and delivery.
 *
 *   pending --claim--> processing --done--> done
 *                          |--fail (attempt < max)--> pending (next_attempt_at = backoff)
 *                          |--fail (attempt = max)--> dead   (kept for inspection; an admin may requeue it)
 * A row left `processing` by a crashed worker is reclaimed after `lockTimeoutMs`.
 * Delivery is AT LEAST ONCE: receivers must de-duplicate on the event id (payload.id / X-FraudGuard-Event-Id).
 */
const db = require('../config/database');

const iso = (ms = Date.now()) => new Date(ms).toISOString();
const norm = (r) => r && ({ ...r, id: Number(r.id), user_id: Number(r.user_id), attempts: Number(r.attempts), payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload });

async function enqueue({ userId, event, data }) {
  const { lastInsertRowid } = await db.insert(
    "INSERT INTO webhook_outbox (user_id, event, payload, status, next_attempt_at, created_at) VALUES (?, ?, ?, 'pending', ?, ?)",
    [userId, event, JSON.stringify(data), iso(), iso()]);
  return Number(lastInsertRowid);
}

/** Atomically claims up to `limit` due rows (compare-and-set per row, so concurrent workers never share one). */
async function claimDue({ limit = 25, lockTimeoutMs = 60000, now = Date.now() } = {}) {
  const staleBefore = iso(now - lockTimeoutMs);
  const candidates = await db.all(
    `SELECT id FROM webhook_outbox WHERE (status = 'pending' AND next_attempt_at <= ?) OR (status = 'processing' AND locked_at < ?) ORDER BY id LIMIT ?`,
    [iso(now), staleBefore, limit]);
  const claimed = [];
  for (const { id } of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const r = await db.run(
      `UPDATE webhook_outbox SET status = 'processing', locked_at = ?, attempts = attempts + 1
        WHERE id = ? AND ((status = 'pending' AND next_attempt_at <= ?) OR (status = 'processing' AND locked_at < ?))`,
      [iso(now), id, iso(now), staleBefore]);
    // eslint-disable-next-line no-await-in-loop
    if (r.changes) claimed.push(norm(await db.get('SELECT * FROM webhook_outbox WHERE id = ?', [id])));
  }
  return claimed;
}

const markDone = (id) => db.run("UPDATE webhook_outbox SET status = 'done', processed_at = ?, locked_at = NULL, last_error = NULL WHERE id = ? AND status = 'processing'", [iso(), id]);
async function markFailed(id, { error, maxAttempts, backoffMs, attempts }) {
  const dead = attempts >= maxAttempts;
  return db.run(
    "UPDATE webhook_outbox SET status = ?, last_error = ?, locked_at = NULL, next_attempt_at = ?, processed_at = ? WHERE id = ? AND status = 'processing'",
    [dead ? 'dead' : 'pending', String(error).slice(0, 300), iso(Date.now() + backoffMs), dead ? iso() : null, id]);
}

async function summary() {
  const rows = await db.all('SELECT status, COUNT(*) AS n FROM webhook_outbox GROUP BY status');
  const out = { pending: 0, processing: 0, done: 0, dead: 0 };
  for (const r of rows) out[r.status] = Number(r.n);
  const oldest = await db.get("SELECT MIN(created_at) AS t FROM webhook_outbox WHERE status IN ('pending','processing')");
  out.oldest_unprocessed_seconds = oldest?.t ? Math.max(0, Math.round((Date.now() - new Date(oldest.t).getTime()) / 1000)) : 0;
  return out;
}
const listByStatus = async (status, limit = 50) => (await db.all('SELECT id, user_id, event, status, attempts, last_error, created_at, processed_at FROM webhook_outbox WHERE status = ? ORDER BY id DESC LIMIT ?', [status, limit])).map((r) => ({ ...r, id: Number(r.id) }));
const requeueDead = (id) => db.run("UPDATE webhook_outbox SET status = 'pending', attempts = 0, next_attempt_at = ?, last_error = NULL WHERE id = ? AND status = 'dead'", [iso(), id]);
const pruneDone = (olderThanDays = 7) => db.run("DELETE FROM webhook_outbox WHERE status = 'done' AND processed_at < ?", [iso(Date.now() - olderThanDays * 86400000)]);

module.exports = { enqueue, claimDue, markDone, markFailed, summary, listByStatus, requeueDead, pruneDone };
