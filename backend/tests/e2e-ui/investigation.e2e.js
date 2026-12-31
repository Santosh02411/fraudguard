/* eslint-env browser */
/**
 * Browser end-to-end for the main investigation workflows. Real Chromium -> real built frontend -> real backend ->
 * real ML service (started by scripts/e2e-ui.sh). Nothing is mocked except where a test deliberately injects a network
 * failure to check how the UI behaves when the server misbehaves.
 */
const fs = require('fs');
const { chromium } = require('playwright');

const UI = process.env.E2E_UI_URL; const API = `${process.env.E2E_BASE_URL}/api/v1`;
const PW = 'Str0ng!Passw0rd1';
let browser; let page; let cust; let adminToken;

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, body: json };
}
const flag = (token, merchant) => api('POST', '/transactions', { token, body: { amount: 8800, merchant, category: 'crypto', location: 'Lagos, NG', card_type: 'prepaid' } });

async function signIn(p, username, password) {
  await p.goto(`${UI}/login`);
  await p.getByPlaceholder('Enter username').fill(username);
  await p.getByPlaceholder('Enter password').fill(password);
  await p.locator('form button[type="submit"]').click();
  await p.waitForURL((u) => !u.pathname.startsWith('/login'));
}

beforeAll(async () => {
  browser = await chromium.launch();
  const name = `ui_${Date.now()}`;
  expect((await api('POST', '/auth/register', { body: { username: name, email: `${name}@example.com`, password: PW } })).status).toBe(201);
  cust = (await api('POST', '/auth/login', { body: { username: name, password: PW } })).body.accessToken;
  adminToken = (await api('POST', '/auth/login', { body: { username: 'admin', password: process.env.E2E_ADMIN_PASSWORD } })).body.accessToken;
  // three flagged purchases = three alerts to work: one resolved singly, two in a bulk, one into a case
  for (const m of ['Crypto Exchange A', 'Crypto Exchange B', 'Crypto Exchange C']) expect((await flag(cust, m)).status).toBe(201);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await signIn(page, 'admin', process.env.E2E_ADMIN_PASSWORD);
});
afterAll(async () => { await browser?.close(); });

describe('investigation workflow', () => {
  test('the alerts queue shows the flagged purchases with formatted money and dates', async () => {
    await page.goto(`${UI}/alerts`);
    await page.getByText('Crypto Exchange A').first().waitFor();
    await page.getByText('$8,800.00').first().waitFor();
    const text = await page.locator('body').innerText();          // shared currency formatter
    expect(text).not.toMatch(/Invalid Date|NaN/);
  });

  test('bulk resolve asks for confirmation, cancelling changes nothing, confirming reports what happened', async () => {
    await page.goto(`${UI}/alerts`);
    await page.getByText('Crypto Exchange A').first().waitFor();
    const rowOf = (m) => page.locator('div,tr,li').filter({ hasText: m }).filter({ has: page.getByLabel('Select') }).last();
    await rowOf('Crypto Exchange A').getByLabel('Select').click();
    await rowOf('Crypto Exchange B').getByLabel('Select').click();
    await page.getByText('2 selected').waitFor();

    await page.getByRole('button', { name: /confirm fraud/i }).click();
    const dlg = page.getByRole('dialog');
    await dlg.waitFor();
    await expect(dlg.innerText()).resolves.toMatch(/Resolve 2 alerts as confirmed fraud/);
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await dlg.waitFor({ state: 'detached' });
    const before = (await api('GET', '/alerts?limit=50', { token: adminToken })).body.alerts.filter((a) => /Crypto Exchange [AB]/.test(a.merchant));
    expect(before.every((a) => !a.resolved)).toBe(true);

    await page.getByRole('button', { name: /confirm fraud/i }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Resolve' }).click();
    await page.getByText(/Bulk resolve: 2 resolved/).waitFor();
    const after = (await api('GET', '/alerts?limit=50', { token: adminToken })).body.alerts.filter((a) => /Crypto Exchange [AB]/.test(a.merchant));
    expect(after.every((a) => a.resolved && a.verdict === 'confirmed_fraud')).toBe(true);
  });

  test('an investigator opens a case from an alert and finds it in the cases list', async () => {
    await page.goto(`${UI}/alerts`);
    await page.getByText('Crypto Exchange C').first().waitFor();
    const row = page.locator('div,tr,li').filter({ hasText: 'Crypto Exchange C' }).filter({ has: page.getByLabel('Select') }).last();
    await row.getByLabel('Select').click();
    await page.getByRole('button', { name: /create case/i }).click();
    await page.getByLabel('Case title').fill('UI e2e: Lagos crypto burst');
    await page.getByRole('button', { name: /create from 1 item/i }).click();
    await page.waitForURL(/\/cases\/\d+/);
    await page.getByText('UI e2e: Lagos crypto burst').first().waitFor();
    await page.goto(`${UI}/cases`);
    await page.getByText(/UI e2e: Lagos crypto burst/).first().waitFor();
  });

  test('the transaction detail page explains a decision', async () => {
    await page.goto(`${UI}/transactions`);
    await page.getByText('Crypto Exchange C').first().click();
    await page.waitForURL(/\/transactions\/\d+/);
    await page.getByText('$8,800.00').first().waitFor();
    const text = await page.locator('body').innerText();
    expect(text).toMatch(/Crypto Exchange C/);
    expect(text).not.toMatch(/Invalid Date|NaN|undefined/);
  });
});

describe('failure handling', () => {
  test('a server outage on a data page shows an actionable error, and Retry recovers', async () => {
    const p = await browser.newPage();
    await signIn(p, 'admin', process.env.E2E_ADMIN_PASSWORD);
    await p.route('**/api/v1/alerts?*', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Service unavailable', code: 'SERVICE_UNAVAILABLE' }) }));
    await p.goto(`${UI}/alerts`);
    await p.getByRole('alert').first().waitFor();
    await p.getByRole('button', { name: /retry/i }).first().waitFor();
    await p.unroute('**/api/v1/alerts?*');
    await p.getByRole('button', { name: /retry/i }).first().click();
    await p.getByText(/Crypto Exchange/).first().waitFor();
    await p.close();
  });

  test('a rate limit shows a toast that says how long to wait', async () => {
    const p = await browser.newPage();
    await signIn(p, 'admin', process.env.E2E_ADMIN_PASSWORD);
    await p.route('**/api/v1/transactions?*', (r) => r.fulfill({ status: 429, headers: { 'retry-after': '9', 'access-control-allow-origin': UI, 'access-control-expose-headers': 'Retry-After' }, contentType: 'application/json', body: JSON.stringify({ error: 'Too many requests', code: 'RATE_LIMITED' }) }));
    await p.goto(`${UI}/transactions`);
    await p.getByText(/Too many requests\. Try again in 9s/).waitFor();
    await p.close();
  });

  test('an expired session sends the user to sign in with a notice', async () => {
    const p = await browser.newPage();
    await signIn(p, 'admin', process.env.E2E_ADMIN_PASSWORD);
    await p.evaluate(() => { localStorage.setItem('fg_access_token', 'garbage'); localStorage.setItem('fg_refresh_token', 'garbage'); });
    await p.goto(`${UI}/alerts`);
    await p.waitForURL(/\/login/);
    await p.close();
  });
});

const PAGES = ['/dashboard', '/alerts', '/transactions', '/queue', '/cases', '/transactions/1/intelligence', '/transactions/compare?ids=1,2', '/disputes', '/analytics', '/feedback', '/customer-profiles', '/settings', '/admin'];

describe('small screens', () => {
  test('no page scrolls sideways at phone width, and the main content is reachable', async () => {
    const p = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await signIn(p, 'admin', process.env.E2E_ADMIN_PASSWORD);
    const offenders = [];
    for (const path of PAGES) {
      await p.goto(`${UI}${path}`);
      await p.waitForLoadState('networkidle');
      const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      if (m.sw > m.iw + 1) {
        const wide = await p.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('[class*="overflow-x"]')).slice(0, 3).map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}`));
        offenders.push({ path, scrollWidth: m.sw, innerWidth: m.iw, wide });
      }
    }
    expect(offenders).toEqual([]);
    await p.close();
  });
});

describe('accessibility (axe on the live pages)', () => {
  test('no serious or critical violations on the main pages', async () => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await signIn(p, 'admin', process.env.E2E_ADMIN_PASSWORD);
    const found = [];
    for (const path of PAGES) {
      await p.goto(`${UI}${path}`);
      await p.waitForLoadState('networkidle');
      await p.addScriptTag({ content: fs.readFileSync(process.env.AXE_PATH, 'utf8') });
      const res = await p.evaluate(async () => (await window.axe.run(document, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })).violations
        .filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) })));
      if (res.length) found.push({ path, res });
    }
    expect(found).toEqual([]);
    await p.close();
  });
});
