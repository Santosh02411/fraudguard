/**
 * Drains the webhook outbox: claims due rows, fans each out to the account's subscribed webhooks, then marks it done.
 * The per-webhook retry queue in webhookService still handles a slow or failing RECEIVER; this layer guarantees the
 * event is never lost between the database commit and the first delivery attempt (process crash, restart, deploy).
 * Delivery to each receiver is at-least-once; every delivery carries a stable event id for de-duplication.
 */
const config = require('../config/env');
const logger = require('../config/logger');
const outbox = require('../models/outboxRepository');
const webhookService = require('./webhookService');
const lifecycle = require('./lifecycle');

const BACKOFF_MS = (attempt) => Math.min(5 * 60 * 1000, 2000 * 2 ** (attempt - 1));
let draining = false;

async function drainOnce({ limit = 25 } = {}) {
  if (draining) return { processed: 0, skipped: true };
  draining = true;
  let processed = 0;
  try {
    const rows = await outbox.claimDue({ limit });
    for (const row of rows) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await webhookService.fanOut(row.user_id, row.event, row.payload, { eventId: `evt_${row.id}` });
        // eslint-disable-next-line no-await-in-loop
        await outbox.markDone(row.id);
        processed += 1;
      } catch (err) {
        logger.warn('Outbox delivery step failed; will retry', { outboxId: row.id, attempts: row.attempts, error: err.message });
        // eslint-disable-next-line no-await-in-loop
        await outbox.markFailed(row.id, { error: err.message, attempts: row.attempts, maxAttempts: config.outbox.maxAttempts, backoffMs: BACKOFF_MS(row.attempts) });
      }
    }
  } finally {
    draining = false;
  }
  return { processed };
}

/** Low-latency path: right after a commit, try to deliver without waiting for the next worker tick. Never throws. */
function kick() {
  if (lifecycle.isDraining()) return;
  setImmediate(() => { drainOnce().catch((err) => logger.error('Outbox kick failed', { error: err.message })); });
}

function start() {
  if (!config.outbox.intervalMs) return () => {};
  return lifecycle.runEvery('webhook_outbox', config.outbox.intervalMs, () => drainOnce());
}

module.exports = { drainOnce, kick, start, BACKOFF_MS };
