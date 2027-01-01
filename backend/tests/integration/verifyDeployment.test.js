/** The deployment checker against stub servers: a correct deployment passes, each misconfiguration is caught. */
const http = require('http');
const { verify } = require('../../ops/verifyDeployment');

function stub(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}
const json = (res, code, body, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', ...h }); res.end(JSON.stringify(body)); };
const ORIGIN = 'https://app.example.com';

function backend(over = {}) {
  const o = { env: 'production', db: 'ok', ml: 'ok', cors: 'exact', adminLogin: 401, metrics: 404, powered: false, ...over };
  return (req, res) => {
    const h = o.powered ? { 'x-powered-by': 'Express' } : {};
    if (req.method === 'OPTIONS') {
      const origin = req.headers.origin;
      const allow = o.cors === 'wildcard' ? '*' : (o.cors === 'exact' && origin === ORIGIN) ? origin : null;
      res.writeHead(204, allow ? { 'access-control-allow-origin': allow, ...h } : h); return res.end();
    }
    if (req.url === '/api/v1/health/live') return json(res, 200, { status: 'alive' }, h);
    if (req.url === '/api/v1/health') return json(res, 200, { status: 'ok', env: o.env }, h);
    if (req.url === '/api/v1/health/ready') return json(res, o.db === 'ok' ? 200 : 503, { checks: { database: o.db, ml_service: o.ml }, workers: [] }, h);
    if (req.url === '/api/v1/auth/login') return json(res, o.adminLogin, {}, h);
    if (req.url === '/metrics') return json(res, o.metrics, {}, h);
    return json(res, 404, {}, h);
  };
}
const run = async (over, extra = {}) => {
  const { s, url } = await stub(backend(over));
  try { return await verify({ baseUrl: url, expectEnv: 'production', frontendOrigin: ORIGIN, allowHttp: true, ...extra }); } finally { s.close(); }
};
const status = (r, name) => r.checks.find((c) => c.name === name)?.status;

test('a correctly configured backend passes every functional check (http allowed only because this is a local stub)', async () => {
  const r = await run({});
  expect(r.ok).toBe(true);
  expect(status(r, 'base URL uses https')).toBe('warn');
  expect(status(r, 'CORS allows the frontend origin')).toBe('pass');
  expect(status(r, 'CORS blocks other origins')).toBe('pass');
});

test('plain-http base URL fails unless explicitly allowed', async () => {
  const r = await run({}, { allowHttp: false });
  expect(status(r, 'base URL uses https')).toBe('fail');
  expect(r.ok).toBe(false);
});

test.each([
  ['wrong environment', { env: 'development' }, 'NODE_ENV matches expectation'],
  ['database down', { db: 'unavailable' }, 'readiness (database reachable)'],
  ['ML unreachable in production', { ml: 'unavailable' }, 'backend can reach the ML service'],
  ['wildcard CORS', { cors: 'wildcard' }, 'CORS is not a wildcard'],
  ['frontend origin not allowed', { cors: 'none' }, 'CORS allows the frontend origin'],
  ['default admin password works', { adminLogin: 200 }, 'default admin credentials rejected'],
  ['X-Powered-By leaks', { powered: true }, 'no X-Powered-By header'],
])('catches: %s', async (_n, over, check) => {
  const r = await run(over);
  expect(status(r, check)).toBe('fail');
  expect(r.ok).toBe(false);
});

test('wildcard CORS also fails the "blocks other origins" check', async () => {
  expect(status(await run({ cors: 'wildcard' }), 'CORS blocks other origins')).toBe('fail');
});

test('publicly readable /metrics is a warning, not a failure', async () => {
  const r = await run({ metrics: 200 });
  expect(status(r, '/metrics not publicly readable')).toBe('warn');
  expect(r.ok).toBe(true);
});

test('an unreachable host fails cleanly instead of throwing', async () => {
  const r = await verify({ baseUrl: 'http://127.0.0.1:1', allowHttp: true, expectEnv: 'production' });
  expect(r.ok).toBe(false);
  expect(r.checks.some((c) => c.status === 'fail' && /request failed/.test(c.detail))).toBe(true);
});

describe('ML storage checks', () => {
  const mlStub = (storage) => stub((req, res) => {
    if (req.url === '/health') return json(res, 200, { status: 'ok' });
    if (req.url === '/docs') return json(res, 404, {});
    if (req.url === '/ops/storage') return req.headers['x-ml-api-key'] === 'k' ? json(res, 200, storage) : json(res, 403, {});
    return json(res, 404, {});
  });
  const good = { registry: { path: '/app/models/registry', writable: true, on_separate_volume: true }, monitor_db: { path: '/app/models/monitor.db', writable: true, on_separate_volume: true }, signing_key_configured: true };

  test('persistent, signed storage passes', async () => {
    const ml = await mlStub(good); const { s, url } = await stub(backend());
    const r = await verify({ baseUrl: url, allowHttp: true, expectEnv: 'production', mlUrl: ml.url, mlKey: 'k' });
    ml.s.close(); s.close();
    expect(status(r, 'model registry on a mounted volume')).toBe('pass');
    expect(status(r, 'manifest signing key configured')).toBe('pass');
  });

  test('ephemeral storage and a missing signing key fail in production', async () => {
    const ml = await mlStub({ ...good, registry: { ...good.registry, on_separate_volume: false }, monitor_db: { ...good.monitor_db, on_separate_volume: false }, signing_key_configured: false });
    const { s, url } = await stub(backend());
    const r = await verify({ baseUrl: url, allowHttp: true, expectEnv: 'production', mlUrl: ml.url, mlKey: 'k' });
    ml.s.close(); s.close();
    for (const n of ['model registry on a mounted volume', 'monitoring DB on a mounted volume', 'manifest signing key configured']) expect(status(r, n)).toBe('fail');
  });

  test('the same findings are only warnings outside production', async () => {
    const ml = await mlStub({ ...good, registry: { ...good.registry, on_separate_volume: false }, signing_key_configured: false });
    const { s, url } = await stub(backend({ env: 'development' }));
    const r = await verify({ baseUrl: url, allowHttp: true, expectEnv: 'development', mlUrl: ml.url, mlKey: 'k' });
    ml.s.close(); s.close();
    expect(status(r, 'model registry on a mounted volume')).toBe('warn');
  });

  test('a wrong key is reported, not silently skipped', async () => {
    const ml = await mlStub(good); const { s, url } = await stub(backend());
    const r = await verify({ baseUrl: url, allowHttp: true, expectEnv: 'production', mlUrl: ml.url, mlKey: 'wrong' });
    ml.s.close(); s.close();
    expect(status(r, 'ML storage report')).toBe('fail');
  });
});
