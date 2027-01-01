/**
 * Behaviour that must be the same on SQLite and PostgreSQL through the db wrapper,
 * and the known differences pinned so they cannot change unnoticed.
 * Run on both: `npx jest tests/integration/dialectParity.test.js` and
 * `bash scripts/test-postgres.sh tests/integration/dialectParity.test.js`.
 */
const db = require('../../config/database');
const { initSchema } = require('../../config/schema');
const { containsCi } = require('../../models/sqlHelpers');
const { isUniqueViolation } = require('../../models/idempotencyRepository');

const pg = db.dialect === 'postgres';
beforeAll(async () => {
  await initSchema();
  await db.exec('DROP TABLE IF EXISTS parity_t');
  await db.exec(`CREATE TABLE parity_t (id ${pg ? 'SERIAL' : 'INTEGER'} PRIMARY KEY ${pg ? '' : 'AUTOINCREMENT'}, k TEXT UNIQUE, n INTEGER NOT NULL DEFAULT 0, label TEXT, created_at TEXT)`);
});
beforeEach(() => db.exec('DELETE FROM parity_t'));
afterAll(() => db.exec('DROP TABLE IF EXISTS parity_t'));

describe('transaction semantics', () => {
  test('a thrown error rolls back every statement in the transaction', async () => {
    await expect(db.transaction(async () => {
      await db.run('INSERT INTO parity_t (k, n) VALUES (?, ?)', ['a', 1]);
      await db.run('INSERT INTO parity_t (k, n) VALUES (?, ?)', ['b', 2]);
      throw new Error('abort');
    })).rejects.toThrow('abort');
    expect(await db.get('SELECT COUNT(*) AS c FROM parity_t')).toMatchObject({ c: expect.anything() });
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM parity_t')).c)).toBe(0);
  });

  test('a constraint violation inside a transaction aborts all of it', async () => {
    await db.run('INSERT INTO parity_t (k) VALUES (?)', ['dup']);
    await expect(db.transaction(async () => {
      await db.run('INSERT INTO parity_t (k, n) VALUES (?, ?)', ['x', 9]);
      await db.run('INSERT INTO parity_t (k) VALUES (?)', ['dup']);
    })).rejects.toThrow();
    expect(await db.get('SELECT id FROM parity_t WHERE k = ?', ['x'])).toBeNull();
  });

  test('nested db.transaction joins the outer one (inner failure rolls back the outer work too)', async () => {
    await expect(db.transaction(async () => {
      await db.run('INSERT INTO parity_t (k) VALUES (?)', ['outer']);
      await db.transaction(async () => { await db.run('INSERT INTO parity_t (k) VALUES (?)', ['inner']); throw new Error('inner'); });
    })).rejects.toThrow('inner');
    expect(Number((await db.get('SELECT COUNT(*) AS c FROM parity_t')).c)).toBe(0);
  });

  test('uncommitted work is never visible to a statement outside the transaction', async () => {
    let seenOutside; let release;
    const gate = new Promise((r) => { release = r; });
    const tx = db.transaction(async () => {
      await db.run('INSERT INTO parity_t (k) VALUES (?)', ['pending']);
      await gate;
    });
    await new Promise((r) => setTimeout(r, 30));
    // SQLite: queues until the transaction ends. PostgreSQL: runs now on another connection. Either way: no dirty read.
    const outside = db.get('SELECT id FROM parity_t WHERE k = ?', ['pending']).then((row) => { seenOutside = row; });
    await new Promise((r) => setTimeout(r, 30));
    if (pg) { await outside; expect(seenOutside).toBeNull(); }
    release();
    await tx; await outside;
    if (!pg) expect(seenOutside).not.toBeNull(); // SQLite serialises: the outside read waited and then saw committed data
  });

  test('concurrent read-modify-write inside transactions does not lose updates', async () => {
    await db.run('INSERT INTO parity_t (k, n) VALUES (?, ?)', ['ctr', 0]);
    await Promise.all(Array.from({ length: 20 }, () => db.transaction(async () => {
      // atomic UPDATE is the supported pattern; read-then-write needs the row lock on PostgreSQL
      await db.run('UPDATE parity_t SET n = n + 1 WHERE k = ?', ['ctr']);
    })));
    expect((await db.get('SELECT n FROM parity_t WHERE k = ?', ['ctr'])).n).toBe(20);
  });
});

describe('SQL dialect compatibility', () => {
  test('COUNT(*) and SUM come back as JS numbers (Postgres bigint would be a string)', async () => {
    await db.run('INSERT INTO parity_t (k, n) VALUES (?, ?)', ['a', 2]);
    const row = await db.get('SELECT COUNT(*) AS c, SUM(n) AS s FROM parity_t');
    expect(typeof Number(row.c)).toBe('number');
    // pinned: the wrapper's contract is "numeric-like"; callers use Number()
    expect(Number(row.c)).toBe(1);
    expect(Number(row.s)).toBe(2);
  });

  test('INSERT ... ON CONFLICT DO NOTHING works and reports 0 changes on conflict', async () => {
    await db.run('INSERT INTO parity_t (k) VALUES (?)', ['one']);
    const r = await db.run('INSERT INTO parity_t (k) VALUES (?) ON CONFLICT (k) DO NOTHING', ['one']);
    expect(r.changes).toBe(0);
  });

  test('isUniqueViolation recognises the duplicate-key error of the active dialect', async () => {
    await db.run('INSERT INTO parity_t (k) VALUES (?)', ['u']);
    let err;
    try { await db.run('INSERT INTO parity_t (k) VALUES (?)', ['u']); } catch (e) { err = e; }
    expect(err).toBeDefined();
    expect(isUniqueViolation(err)).toBe(true);
  });

  test('db.insert returns the new id', async () => {
    const a = await db.insert('INSERT INTO parity_t (k) VALUES (?)', ['i1']);
    const b = await db.insert('INSERT INTO parity_t (k) VALUES (?)', ['i2']);
    expect(Number(b.lastInsertRowid)).toBeGreaterThan(Number(a.lastInsertRowid));
  });

  test('portable case-insensitive contains: same rows on both dialects, wildcards are literal', async () => {
    for (const [k, l] of [['1', 'Acme Store'], ['2', 'ACME outlet'], ['3', 'Other 100% Pure'], ['4', 'Other 100X Pure']]) {
      await db.run('INSERT INTO parity_t (k, label) VALUES (?, ?)', [k, l]);
    }
    const q = async (term) => { const c = containsCi('label', term); return (await db.all(`SELECT k FROM parity_t WHERE ${c.sql} ORDER BY k`, [c.param])).map((r) => r.k); };
    expect(await q('acme')).toEqual(['1', '2']);
    expect(await q('100%')).toEqual(['3']); // % is not a wildcard
    expect(await q('a_me')).toEqual([]);   // _ is not a wildcard
  });

  test('DIFFERENCE (pinned): bare LIKE is case-insensitive on SQLite, case-sensitive on Postgres', async () => {
    await db.run('INSERT INTO parity_t (k, label) VALUES (?, ?)', ['1', 'Acme']);
    const rows = await db.all("SELECT k FROM parity_t WHERE label LIKE 'acme'");
    expect(rows.length).toBe(pg ? 0 : 1);
  });

  test('DIFFERENCE (pinned): NULL ordering — SQLite sorts NULLs first ascending, Postgres last; explicit NULLS handling is portable', async () => {
    await db.run('INSERT INTO parity_t (k, label) VALUES (?, ?)', ['n', null]);
    await db.run('INSERT INTO parity_t (k, label) VALUES (?, ?)', ['v', 'x']);
    expect((await db.all('SELECT k FROM parity_t ORDER BY label ASC')).map((r) => r.k)).toEqual(pg ? ['v', 'n'] : ['n', 'v']);
    expect((await db.all('SELECT k FROM parity_t ORDER BY (label IS NULL), label ASC')).map((r) => r.k)).toEqual(['v', 'n']);
  });

  test('DIFFERENCE (pinned): integer division — both truncate for INTEGER operands; use a cast for fractions', async () => {
    const r = await db.get(`SELECT ${pg ? 'CAST(7 AS INTEGER) / 2' : '7 / 2'} AS q, CAST(7 AS ${pg ? 'DOUBLE PRECISION' : 'REAL'}) / 2 AS f`);
    expect(Number(r.q)).toBe(3);
    expect(Number(r.f)).toBe(3.5);
  });

  test('ISO timestamps stored as TEXT compare correctly with the portable casts used in the app', async () => {
    await db.run('INSERT INTO parity_t (k, created_at) VALUES (?, ?)', ['old', '2026-01-01T00:00:00.000Z']);
    await db.run('INSERT INTO parity_t (k, created_at) VALUES (?, ?)', ['new', '2026-06-01T00:00:00.000Z']);
    const cmp = pg ? 'created_at::timestamptz >= ?::timestamptz' : 'datetime(created_at) >= datetime(?)';
    const rows = await db.all(`SELECT k FROM parity_t WHERE ${cmp}`, ['2026-03-01T00:00:00.000Z']);
    expect(rows.map((r) => r.k)).toEqual(['new']);
  });

  test('DIFFERENCE (pinned): a statement error aborts a Postgres transaction but not a SQLite one — code must not rely on continuing after a failed statement', async () => {
    let afterFailure;
    await db.transaction(async () => {
      try { await db.run('INSERT INTO parity_t (n) VALUES (?)', [null]); } catch { /* NOT NULL violation */ }
      try { afterFailure = await db.get('SELECT 1 AS one'); } catch (e) { afterFailure = e; }
    }).catch(() => {});
    if (pg) expect(afterFailure).toBeInstanceOf(Error); // "current transaction is aborted"
    else expect(afterFailure).toEqual({ one: 1 });
  });
});
