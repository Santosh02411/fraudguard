const lifecycle = require('../../services/lifecycle');

jest.mock('../../config/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
afterEach(() => lifecycle.resetForTests());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('workers', () => {
  test('a worker records heartbeats, never overlaps itself, and survives a failing run', async () => {
    let concurrent = 0; let maxConcurrent = 0; let calls = 0;
    lifecycle.runEvery('w', 10, async () => {
      calls += 1; concurrent += 1; maxConcurrent = Math.max(maxConcurrent, concurrent);
      await wait(25); concurrent -= 1;
      if (calls === 2) throw new Error('boom');
    });
    await wait(150);
    const w = lifecycle.workerStatus().find((x) => x.name === 'w');
    expect(maxConcurrent).toBe(1);
    expect(w.runs).toBeGreaterThanOrEqual(3);
    expect(w.failures).toBe(1);
    expect(w.last_success_at).toBeTruthy();
  });

  test('a worker that stops beating is reported stale; a failing one is reported failing', () => {
    const w = lifecycle.register('slow', { intervalMs: 1000 });
    w.lastRunAt = Date.now() - 5000;
    expect(lifecycle.workerStatus().find((x) => x.name === 'slow').status).toBe('stale');
    w.lastRunAt = Date.now(); w.lastError = 'db down';
    expect(lifecycle.workerStatus().find((x) => x.name === 'slow').status).toBe('failing');
    w.lastError = null;
    expect(lifecycle.workerStatus().find((x) => x.name === 'slow').status).toBe('ok');
  });

  test('a worker that has never run is stale only after three intervals', () => {
    const w = lifecycle.register('new', { intervalMs: 1000 });
    expect(lifecycle.workerStatus(w.startedAt + 2500).find((x) => x.name === 'new').status).toBe('ok');
    expect(lifecycle.workerStatus(w.startedAt + 3500).find((x) => x.name === 'new').status).toBe('stale');
  });
});

describe('shutdown', () => {
  const fakeServer = (closeDelay = 0) => {
    const s = { listening: true, closed: false, idleClosed: false };
    s.close = (cb) => { setTimeout(() => { s.closed = true; s.listening = false; cb(); }, closeDelay); };
    s.closeIdleConnections = () => { s.idleClosed = true; };
    return s;
  };

  test('drains: flags draining, stops workers, closes the server, then runs closers in order, then exits 0', async () => {
    const order = []; let stopped = false;
    lifecycle.runEvery('w', 10, async () => { order.push('tick'); });
    const server = fakeServer(20); const exit = jest.fn();
    const p = lifecycle.shutdown({ server, exit, timeoutMs: 2000, closers: [async () => { order.push('realtime'); }, async () => { order.push('db'); }] });
    expect(lifecycle.isDraining()).toBe(true);
    await p;
    stopped = lifecycle.workerStatus().every((w) => w.status === 'stopped');
    expect(stopped).toBe(true);
    expect(server.closed && server.idleClosed).toBe(true);
    expect(order.filter((x) => x !== 'tick')).toEqual(['realtime', 'db']);
    expect(exit).toHaveBeenCalledWith(0);
  });

  test('a failing cleanup step does not block the rest', async () => {
    const ran = []; const exit = jest.fn();
    await lifecycle.shutdown({ server: fakeServer(), exit, closers: [async () => { throw new Error('x'); }, async () => { ran.push('db'); }] });
    expect(ran).toEqual(['db']); expect(exit).toHaveBeenCalledWith(0);
  });

  test('a request that never finishes cannot block shutdown forever: forced exit after the timeout', async () => {
    const hang = { listening: true, close: () => {}, closeIdleConnections: () => {} };
    const exit = jest.fn();
    lifecycle.shutdown({ server: hang, exit, timeoutMs: 50 });
    await wait(120);
    expect(exit).toHaveBeenCalledWith(1);
  });

  test('is idempotent: a second signal does not start a second shutdown', async () => {
    const exit = jest.fn(); const server = fakeServer();
    await lifecycle.shutdown({ server, exit });
    await lifecycle.shutdown({ server, exit });
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
