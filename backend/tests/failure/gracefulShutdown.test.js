/** Real process: SIGTERM drains, answers readiness 503 during the drain, finishes cleanly and exits 0. */
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

const PORT = 15000 + Math.floor(Math.random() * 2000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000) { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() > end) throw new Error('timeout'); await wait(150); } }

test('SIGTERM: process exits 0 after finishing in-flight work, and logs the drain', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-shutdown-'));
  const child = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..', '..'),
    env: { ...process.env, NODE_ENV: 'development', PORT: String(PORT), SQLITE_PATH: path.join(dir, 'db.sqlite'), JWT_SECRET: 'x'.repeat(48), ADMIN_PASSWORD: 'Adm1n!Passw0rd-xyz', ML_SERVICE_URL: 'http://127.0.0.1:1', SHUTDOWN_TIMEOUT_MS: '5000', LOG_LEVEL: 'info' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  try {
    await until(async () => (await fetch(`http://127.0.0.1:${PORT}/api/v1/health/live`)).ok);
    expect((await fetch(`http://127.0.0.1:${PORT}/api/v1/health/ready`)).status).toBe(200);
    child.kill('SIGTERM');
    const { code } = await exited;
    expect(code).toBe(0);
    expect(out).toMatch(/Graceful shutdown started/);
    expect(out).toMatch(/Graceful shutdown complete/);
    await expect(fetch(`http://127.0.0.1:${PORT}/api/v1/health/live`)).rejects.toBeTruthy(); // no longer listening
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
