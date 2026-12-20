/**
 * Process lifecycle: background-worker heartbeats, a "draining" flag for readiness, and graceful shutdown.
 *
 * Workers: every periodic job is started with runEvery(), which records a heartbeat after each run (success or
 * failure). A worker is `stale` when its last run is older than 3x its interval (or it has never run 3 intervals after
 * start) — a wedged or dead timer is visible on /health/ready instead of silently doing nothing.
 *
 * Shutdown (SIGTERM/SIGINT): flip to draining (readiness answers 503 so the load balancer stops sending traffic),
 * stop the workers, stop accepting connections and let in-flight requests finish, close the realtime server, then
 * close the database — with a hard timeout so a stuck request cannot block a deploy forever.
 */
const logger = require('../config/logger');

const workers = new Map();
let draining = false;

function register(name, { intervalMs, critical = true } = {}) {
  workers.set(name, { name, intervalMs, critical, startedAt: Date.now(), lastRunAt: null, lastSuccessAt: null, lastError: null, runs: 0, failures: 0, running: false });
  return workers.get(name);
}

/** Starts `fn` every `intervalMs`, with overlap protection and a heartbeat. Returns a stop function. */
function runEvery(name, intervalMs, fn, { critical = true, immediate = false } = {}) {
  const w = register(name, { intervalMs, critical });
  const tick = async () => {
    if (w.running || draining) return;
    w.running = true;
    try { await fn(); w.lastSuccessAt = Date.now(); w.lastError = null; } catch (err) {
      w.failures += 1; w.lastError = String(err.message || err).slice(0, 300);
      logger.error('Background worker run failed', { worker: name, error: w.lastError });
    } finally { w.running = false; w.lastRunAt = Date.now(); w.runs += 1; }
  };
  const handle = setInterval(() => { tick(); }, intervalMs);
  handle.unref?.();
  if (immediate) tick();
  const stop = () => { clearInterval(handle); w.stopped = true; };
  w.stop = stop;
  return stop;
}

function workerStatus(now = Date.now()) {
  return [...workers.values()].map((w) => {
    const reference = w.lastRunAt ?? w.startedAt;
    const stale = !w.stopped && now - reference > 3 * w.intervalMs;
    return { name: w.name, interval_ms: w.intervalMs, critical: w.critical, status: w.stopped ? 'stopped' : stale ? 'stale' : (w.lastError ? 'failing' : 'ok'),
      last_run_at: w.lastRunAt ? new Date(w.lastRunAt).toISOString() : null, last_success_at: w.lastSuccessAt ? new Date(w.lastSuccessAt).toISOString() : null,
      runs: w.runs, failures: w.failures, last_error: w.lastError };
  });
}

const isDraining = () => draining;
const stopWorkers = () => { for (const w of workers.values()) w.stop?.(); };

/**
 * @param {object} o
 * @param {import('http').Server} o.server
 * @param {Array<() => (void|Promise<void>)>} [o.closers] extra async cleanup, run after connections drain (realtime, db)
 * @param {number} [o.timeoutMs]
 * @param {(code:number)=>void} [o.exit]
 */
async function shutdown({ server, closers = [], timeoutMs = 15000, exit = (c) => process.exit(c), reason = 'signal' }) {
  if (draining) return;
  draining = true;
  logger.warn('Graceful shutdown started', { reason, timeoutMs });
  const force = setTimeout(() => { logger.error('Graceful shutdown timed out; forcing exit'); exit(1); }, timeoutMs);
  force.unref?.();
  try {
    stopWorkers();
    await new Promise((resolve) => {
      if (!server || !server.listening) return resolve();
      server.close(() => resolve());          // stop accepting; resolves when open connections end
      server.closeIdleConnections?.();         // keep-alive sockets with no request in flight
    });
    for (const close of closers) {
      // eslint-disable-next-line no-await-in-loop
      try { await close(); } catch (err) { logger.error('Shutdown cleanup step failed', { error: err.message }); }
    }
    clearTimeout(force);
    logger.info('Graceful shutdown complete');
    exit(0);
  } catch (err) {
    logger.error('Graceful shutdown failed', { error: err.message });
    exit(1);
  }
}

function resetForTests() { stopWorkers(); workers.clear(); draining = false; }

module.exports = { register, runEvery, workerStatus, isDraining, stopWorkers, shutdown, resetForTests };
