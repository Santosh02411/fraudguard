/** The shared axios instance: classifies every failure and raises one central notice for the ones no page owns. */
import { api } from './AuthContext';
import { subscribeApiNotices } from '../utils/apiError';

const reject = (status, data = {}, headers = {}) => (config) => Promise.reject(Object.assign(new Error(`HTTP ${status}`), { config, response: { status, data, headers, config } }));
let notices; let off; let original;
beforeEach(() => { notices = []; off = subscribeApiNotices((n) => notices.push(n)); original = api.defaults.adapter; localStorage.clear(); });
afterEach(() => { off(); api.defaults.adapter = original; });

const call = (adapter, cfg = {}) => { api.defaults.adapter = adapter; return api.get('/x', cfg).catch((e) => e); };

test('429 raises a rate-limit warning and attaches the classified error', async () => {
  const err = await call(reject(429, { code: 'RATE_LIMITED' }, { 'retry-after': '7' }));
  expect(err.friendly).toMatchObject({ kind: 'rate_limit', retryAfterSec: 7 });
  expect(notices).toEqual([{ kind: 'warning', message: expect.stringMatching(/7s/) }]);
});
test('a network failure and a 503 each raise an outage error notice', async () => {
  const net = await call((config) => Promise.reject(Object.assign(new Error('Network Error'), { config, request: {} })));
  expect(net.friendly.kind).toBe('offline');
  const out = await call(reject(503, { code: 'SERVICE_UNAVAILABLE' }));
  expect(out.friendly.kind).toBe('outage');
  expect(notices.map((n) => n.kind)).toEqual(['error', 'error']);
});
test('a 500 notice includes the request id', async () => {
  await call(reject(500, { code: 'INTERNAL_ERROR', requestId: 'abc-1' }));
  expect(notices[0].message).toMatch(/abc-1/);
});
test('validation, 404 and 409 stay with the page: no global notice, but still classified', async () => {
  for (const [s, k] of [[400, 'validation'], [404, 'not_found'], [409, 'conflict']]) {
    const err = await call(reject(s, { error: 'x' }));
    expect(err.friendly.kind).toBe(k);
  }
  expect(notices).toEqual([]);
});
test('a request marked silent never raises a notice (background polling)', async () => {
  await call(reject(503), { silent: true });
  expect(notices).toEqual([]);
});
test('an expired session with a failed refresh clears storage, warns once and sends the user to sign in', async () => {
  localStorage.setItem('fg_refresh_token', 'r'); localStorage.setItem('fg_access_token', 'a'); localStorage.setItem('fg_user', '{}');
  const original = window.location;
  delete window.location; window.location = { href: '' };
  const axios = require('axios');
  const post = jest.spyOn(axios, 'post').mockRejectedValue(new Error('refresh failed'));
  await call(reject(401, { code: 'UNAUTHORIZED' }));
  expect(localStorage.getItem('fg_access_token')).toBeNull();
  expect(window.location.href).toBe('/login?reason=expired');
  expect(notices.some((n) => /session has expired/.test(n.message))).toBe(true);
  post.mockRestore(); window.location = original;
});
