#!/usr/bin/env node
/** node scripts/verify-deployment.js https://api.example.com --expect-env production --frontend-origin https://app.example.com [--ml-url http://ml:8001] [--allow-http]
 *  ML key from env ML_SERVICE_API_KEY. Exit 1 when any check fails. */
const { verify } = require('../ops/verifyDeployment');
const a = process.argv.slice(2);
const val = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
(async () => {
  const baseUrl = a.find((x) => /^https?:\/\//.test(x));
  if (!baseUrl) { console.error('Usage: verify-deployment.js BASE_URL [--expect-env production|staging] [--frontend-origin URL] [--ml-url URL] [--allow-http]'); process.exit(2); }
  const r = await verify({ baseUrl, expectEnv: val('--expect-env'), frontendOrigin: val('--frontend-origin'), mlUrl: val('--ml-url'), mlKey: process.env.ML_SERVICE_API_KEY, allowHttp: a.includes('--allow-http') });
  const icon = { pass: 'PASS', fail: 'FAIL', warn: 'WARN', skip: 'SKIP' };
  for (const c of r.checks) console.log(`${icon[c.status]}  ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  console.log(r.ok ? '\nDeployment checks passed.' : '\nDeployment checks FAILED.');
  process.exit(r.ok ? 0 : 1);
})();
