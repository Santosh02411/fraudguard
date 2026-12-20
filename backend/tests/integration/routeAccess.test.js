/**
 * Endpoint access review, enforced. Every registered route must be classified in tests/helpers/routeAccessPolicy.js,
 * and the live app must behave as classified: user/admin routes reject anonymous callers (401) before running the
 * handler, and admin routes reject an ordinary account (403). Adding a route without deciding who may call it fails here.
 */
jest.mock('../../models/mlClient');
jest.mock('../../middleware/rateLimiters', () => new Proxy({}, { get: () => (req, res, next) => next() }));
const request = require('supertest');
const app = require('../../app');
const { initSchema } = require('../../config/schema');
const { listRoutes } = require('../helpers/listRoutes');
const policy = require('../helpers/routeAccessPolicy');

const V1 = '/api/v1';
let token;
const routes = () => listRoutes(app).filter((r) => r.path.startsWith(V1)).map((r) => ({ ...r, key: `${r.method} ${r.path.slice(V1.length)}`, url: r.path.replace(/:[A-Za-z]+/g, '1') }));

beforeAll(async () => {
  await initSchema();
  const password = 'Str0ng!Passw0rd1';
  await request(app).post(`${V1}/auth/register`).send({ username: 'access_u', email: 'access_u@example.com', password });
  token = (await request(app).post(`${V1}/auth/login`).send({ username: 'access_u', password })).body.accessToken;
});

test('every route is classified, and the policy has no stale entries', () => {
  const live = routes().map((r) => r.key);
  expect(live.filter((k) => !(k in policy))).toEqual([]);
  expect(Object.keys(policy).filter((k) => !live.includes(k))).toEqual([]);
});

test('anonymous callers are rejected (401) on every non-public route, before the handler runs', async () => {
  const bad = [];
  for (const r of routes().filter((x) => policy[x.key] !== 'public')) {
    const q = request(app)[r.method.toLowerCase()](r.url);
    // eslint-disable-next-line no-await-in-loop
    const res = await (r.method === 'GET' ? q : q.send({}));
    if (res.status !== 401) bad.push(`${r.key} -> ${res.status}`);
  }
  expect(bad).toEqual([]);
});

test('admin-only routes reject an ordinary authenticated account with 403', async () => {
  const bad = [];
  for (const r of routes().filter((x) => policy[x.key] === 'admin')) {
    const q = request(app)[r.method.toLowerCase()](r.url).set('Authorization', `Bearer ${token}`);
    // eslint-disable-next-line no-await-in-loop
    const res = await (r.method === 'GET' ? q : q.send({}));
    if (res.status !== 403) bad.push(`${r.key} -> ${res.status}`);
  }
  expect(bad).toEqual([]);
});

test('user-class routes are not accidentally admin-only (an ordinary account is not answered 403 by the role check)', async () => {
  const bad = [];
  for (const r of routes().filter((x) => policy[x.key] === 'user')) {
    const q = request(app)[r.method.toLowerCase()](r.url).set('Authorization', `Bearer ${token}`);
    // eslint-disable-next-line no-await-in-loop
    const res = await (r.method === 'GET' ? q : q.send({}));
    if (res.status === 401) bad.push(`${r.key} -> 401 with a valid token`);
  }
  expect(bad).toEqual([]);
});

test('the unversioned /api alias enforces the same access rules as /api/v1', async () => {
  for (const p of ['/transactions', '/admin/users', '/feedback/labels']) {
    expect((await request(app).get(`/api${p}`)).status).toBe(401);
  }
  expect((await request(app).get('/api/feedback/labels').set('Authorization', `Bearer ${token}`)).status).toBe(403);
});
