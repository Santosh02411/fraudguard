const express = require('express');
const config = require('../../config/env');

const router = express.Router();

router.use('/auth', require('../auth'));
router.use('/transactions', require('../transactions'));
router.use('/alerts', require('../alerts'));
router.use('/admin', require('../admin'));
router.use('/investigations', require('../investigations'));
router.use('/workspace', require('../workspace'));
router.use('/model-monitoring', require('../modelMonitoring'));
router.use('/verification', require('../verification'));
router.use('/rule-proposals', require('../ruleProposals'));
router.use('/customer-profiles', require('../customerProfiles'));
router.use('/feedback', require('../feedback'));
router.use('/relationships', require('../relationships'));
router.use('/api-keys', require('../apiKeys'));
router.use('/webhooks', require('../webhooks'));
router.use('/disputes', require('../disputes'));
router.use('/events', require('../events'));

// GET /api/v1/health (also reachable, unversioned, at /api/health — see server.js)
router.get('/health', (req, res) => res.json({
  status: 'ok',
  env: config.env,
  api_version: 'v1',
  time: new Date().toISOString(),
}));

// GET /api/v1/health/live — LIVENESS: the process is up and the event loop answers. Never checks dependencies, so an
// orchestrator does not restart a healthy process because the database is briefly down.
router.get('/health/live', (req, res) => res.json({ status: 'alive', time: new Date().toISOString() }));

// GET /api/v1/health/ready — READINESS: should this instance receive traffic? 503 while draining (graceful shutdown)
// or when the database is unavailable. The ML service being down is reported but does not fail readiness (scoring
// degrades to the rule engine). Stale/failing background workers are reported as `degraded` with details (200), so a
// wedged timer is visible without an orchestrator killing a pod that can still serve requests.
router.get('/health/ready', async (req, res) => {
  const lifecycle = require('../../services/lifecycle');
  const checks = { database: 'ok', ml_service: 'unknown', draining: lifecycle.isDraining() };
  let ready = !checks.draining;
  try {
    await require('../../config/database').get('SELECT 1 AS ok');
  } catch (err) {
    checks.database = 'unavailable';
    ready = false;
    require('../../config/logger').error('Readiness check: database unavailable', { error: err.message });
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1000);
    const r = await fetch(`${config.mlServiceUrl}/health`, { signal: ctrl.signal });
    clearTimeout(t);
    checks.ml_service = r.ok ? 'ok' : 'degraded';
  } catch {
    checks.ml_service = 'unavailable (rule-engine fallback active)';
  }
  const workers = lifecycle.workerStatus();
  const unhealthy = workers.filter((w) => w.critical && (w.status === 'stale' || w.status === 'failing'));
  const status = !ready ? 'not_ready' : unhealthy.length ? 'degraded' : 'ready';
  res.set('Cache-Control', 'no-store');
  res.status(ready ? 200 : 503).json({ status, checks, workers, time: new Date().toISOString() });
});

module.exports = router;
