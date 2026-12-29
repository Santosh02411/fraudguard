/**
 * Post-deploy verification of a RUNNING environment: health, HTTPS, CORS, env, storage.
 * Pure over HTTP so it can run from CI or an operator laptop. Secrets come from the
 * environment (ML_SERVICE_API_KEY), never argv. Each check is { name, status: pass|fail|warn|skip, detail }.
 */
const TIMEOUT_MS = 8000;

async function req(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { redirect: 'manual', ...opts, signal: ctrl.signal });
  } finally { clearTimeout(t); }
}

async function verify({ baseUrl, expectEnv, frontendOrigin, mlUrl, mlKey, allowHttp = false, evilOrigin = 'https://evil.example' }) {
  const base = baseUrl.replace(/\/+$/, '');
  const checks = [];
  const add = (name, status, detail = '') => checks.push({ name, status, detail });
  const guard = async (name, fn) => { try { await fn(); } catch (e) { add(name, 'fail', `request failed: ${e.name === 'AbortError' ? 'timeout' : e.message}`); } };
  const prodLike = expectEnv === 'production' || expectEnv === 'staging';

  // --- HTTPS ---
  const isHttps = base.startsWith('https://');
  add('base URL uses https', isHttps ? 'pass' : (allowHttp ? 'warn' : 'fail'), isHttps ? '' : 'plain http base URL');
  if (isHttps) {
    await guard('HSTS header present', async () => {
      const r = await req(`${base}/api/v1/health/live`);
      const h = r.headers.get('strict-transport-security') || '';
      const age = Number((/max-age=(\d+)/.exec(h) || [])[1] || 0);
      add('HSTS header present', age >= 15552000 ? 'pass' : 'fail', h || 'missing');
    });
    await guard('http redirects to https', async () => {
      const r = await req(`${base.replace('https://', 'http://')}/api/v1/alerts`).catch(() => null);
      if (!r) return add('http redirects to https', 'warn', 'plain-http port not reachable (acceptable if the platform blocks it)');
      const loc = r.headers.get('location') || '';
      add('http redirects to https', [301, 302, 307, 308].includes(r.status) && loc.startsWith('https://') ? 'pass' : 'fail', `status ${r.status} ${loc}`);
    });
  }

  // --- health & env ---
  await guard('liveness', async () => {
    const r = await req(`${base}/api/v1/health/live`);
    add('liveness', r.status === 200 ? 'pass' : 'fail', `status ${r.status}`);
  });
  await guard('health endpoint and environment', async () => {
    const r = await req(`${base}/api/v1/health`);
    const j = await r.json().catch(() => ({}));
    add('health endpoint', r.status === 200 ? 'pass' : 'fail', `status ${r.status}`);
    if (expectEnv) add('NODE_ENV matches expectation', j.env === expectEnv ? 'pass' : 'fail', `expected ${expectEnv}, got ${j.env}`);
  });
  await guard('readiness', async () => {
    const r = await req(`${base}/api/v1/health/ready`);
    const j = await r.json().catch(() => ({}));
    add('readiness (database reachable)', r.status === 200 && j.checks?.database === 'ok' ? 'pass' : 'fail', `status ${r.status}, database ${j.checks?.database}`);
    const ml = j.checks?.ml_service;
    add('backend can reach the ML service', ml === 'ok' ? 'pass' : (prodLike ? 'fail' : 'warn'), String(ml));
    if (j.workers?.some((w) => w.critical && ['stale', 'failing'].includes(w.status))) add('background workers healthy', 'fail', JSON.stringify(j.workers.filter((w) => w.status !== 'ok')));
    else add('background workers healthy', 'pass');
  });

  // --- CORS ---
  const preflight = (origin) => req(`${base}/api/v1/health`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
  if (frontendOrigin) {
    await guard('CORS allows the frontend origin', async () => {
      const r = await preflight(frontendOrigin);
      const ao = r.headers.get('access-control-allow-origin');
      add('CORS allows the frontend origin', ao === frontendOrigin ? 'pass' : 'fail', `Access-Control-Allow-Origin: ${ao}`);
      add('CORS is not a wildcard', ao === '*' ? 'fail' : 'pass');
    });
  } else add('CORS allows the frontend origin', 'skip', 'no --frontend-origin given');
  await guard('CORS blocks other origins', async () => {
    const r = await preflight(evilOrigin);
    const ao = r.headers.get('access-control-allow-origin');
    add('CORS blocks other origins', !ao ? 'pass' : 'fail', ao ? `allowed ${ao}` : '');
  });

  // --- hardening ---
  await guard('security headers', async () => {
    const r = await req(`${base}/api/v1/health`);
    add('no X-Powered-By header', r.headers.get('x-powered-by') ? 'fail' : 'pass');
    add('X-Content-Type-Options: nosniff', r.headers.get('x-content-type-options') === 'nosniff' ? 'pass' : 'fail');
  });
  if (prodLike) {
    await guard('default admin credentials rejected', async () => {
      const r = await req(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
      add('default admin credentials rejected', r.status === 200 ? 'fail' : 'pass', `status ${r.status}`);
    });
    await guard('/metrics exposure', async () => {
      const r = await req(`${base}/metrics`);
      add('/metrics not publicly readable', r.status === 200 ? 'warn' : 'pass', r.status === 200 ? 'unauthenticated metrics are reachable from here; restrict at the proxy' : `status ${r.status}`);
    });
  }

  // --- ML service ---
  if (mlUrl) {
    const ml = mlUrl.replace(/\/+$/, '');
    await guard('ML health', async () => {
      const r = await req(`${ml}/health`);
      const j = await r.json().catch(() => ({}));
      add('ML service healthy with a model loaded', r.status === 200 && j.status === 'ok' ? 'pass' : 'fail', JSON.stringify(j));
    });
    if (prodLike) {
      await guard('ML docs hidden', async () => {
        const r = await req(`${ml}/docs`);
        add('ML API docs hidden', r.status === 404 ? 'pass' : 'fail', `status ${r.status}`);
      });
    }
    if (mlKey) {
      await guard('ML storage', async () => {
        const r = await req(`${ml}/ops/storage`, { headers: { 'X-ML-Api-Key': mlKey } });
        if (r.status !== 200) return add('ML storage report', 'fail', `status ${r.status} (is this the right key/role?)`);
        const j = await r.json();
        const sev = prodLike ? 'fail' : 'warn';
        add('model registry writable', j.registry.writable ? 'pass' : 'fail', j.registry.path);
        add('model registry on a mounted volume', j.registry.on_separate_volume ? 'pass' : sev, 'heuristic: path is on a different device than the container root');
        add('monitoring DB on a mounted volume', j.monitor_db.on_separate_volume ? 'pass' : sev, j.monitor_db.path);
        add('manifest signing key configured', j.signing_key_configured ? 'pass' : sev);
      });
    } else add('ML storage report', 'skip', 'set ML_SERVICE_API_KEY to check persistence');
  }
  return { ok: !checks.some((c) => c.status === 'fail'), checks };
}

module.exports = { verify };
