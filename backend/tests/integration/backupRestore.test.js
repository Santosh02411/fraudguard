/**
 * Backup → corrupt/tamper → restore → verify. Uses real files; on PostgreSQL
 * (scripts/test-postgres.sh) it also exercises pg_dump / pg_restore into a second database.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const db = require('../../config/database');
const { initSchema } = require('../../config/schema');
const { backup, restore, verifyBackup } = require('../../ops/backup');

const pg = db.dialect === 'postgres';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-bak-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// SQLite tests need a real file DB: build one separately from the in-memory app DB.
function makeSqliteFile() {
  const file = path.join(dir, `src-${Date.now()}.db`);
  const Database = require('better-sqlite3');
  const d = new Database(file);
  d.pragma('journal_mode = WAL');
  d.exec(`CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, checksum TEXT, applied_at TEXT, execution_ms INTEGER);
          INSERT INTO schema_migrations VALUES (1,'baseline','x','t',0);
          CREATE TABLE tx (id INTEGER PRIMARY KEY, amount REAL, note TEXT);`);
  const ins = d.prepare('INSERT INTO tx (amount, note) VALUES (?, ?)');
  for (let i = 0; i < 500; i++) ins.run(i * 1.5, `row ${i} é✓`);
  d.close();
  return file;
}

(pg ? describe.skip : describe)('SQLite backup and restore', () => {
  test('online backup is consistent, restorable and verified against its manifest', async () => {
    const src = makeSqliteFile();
    const { file, manifest } = await backup({ source: { sqlitePath: src }, outDir: path.join(dir, 'out') });
    expect(manifest.rowCounts).toMatchObject({ tx: 500, schema_migrations: 1 });
    expect(manifest.migrations).toEqual([1]);
    expect(verifyBackup(file).sha256).toBe(manifest.sha256);

    const target = path.join(dir, 'restored.db');
    const r = await restore({ file, target: { sqlitePath: target } });
    expect(r.verified).toBe(true);
    const Database = require('better-sqlite3');
    const d = new Database(target, { readonly: true });
    expect(d.prepare('SELECT note FROM tx WHERE id = 500').get().note).toBe('row 499 é✓');
    d.close();
  });

  test('backup taken while another connection is writing is still consistent', async () => {
    const src = makeSqliteFile();
    const Database = require('better-sqlite3');
    const w = new Database(src); w.pragma('journal_mode = WAL');
    let stop = false;
    const writer = (async () => { while (!stop) { w.prepare('INSERT INTO tx (amount, note) VALUES (1, ?)').run('live'); await new Promise((r) => setImmediate(r)); } })();
    const { file } = await backup({ source: { sqlitePath: src }, outDir: path.join(dir, 'live') });
    stop = true; await writer; w.close();
    expect(verifyBackup(file).dialect).toBe('sqlite');
  });

  test('a tampered backup file is refused', async () => {
    const { file } = await backup({ source: { sqlitePath: makeSqliteFile() }, outDir: path.join(dir, 'tamper') });
    const buf = fs.readFileSync(file); buf[buf.length - 10] ^= 0xff; fs.writeFileSync(file, buf);
    await expect(restore({ file, target: { sqlitePath: path.join(dir, 't.db') } })).rejects.toThrow(/checksum/);
    expect(() => verifyBackup(file)).toThrow(/checksum/);
  });

  test('a backup without its manifest is refused', async () => {
    const { file } = await backup({ source: { sqlitePath: makeSqliteFile() }, outDir: path.join(dir, 'nomf') });
    fs.rmSync(`${file}.json`);
    await expect(restore({ file, target: { sqlitePath: path.join(dir, 'n.db') } })).rejects.toThrow(/Manifest/);
  });

  test('restore never overwrites an existing database unless asked', async () => {
    const { file } = await backup({ source: { sqlitePath: makeSqliteFile() }, outDir: path.join(dir, 'ow') });
    const target = path.join(dir, 'exists.db'); fs.writeFileSync(target, 'precious');
    await expect(restore({ file, target: { sqlitePath: target } })).rejects.toThrow(/exists/);
    expect(fs.readFileSync(target, 'utf8')).toBe('precious');
    await expect(restore({ file, target: { sqlitePath: target }, overwrite: true })).resolves.toMatchObject({ verified: true });
  });

  test('retention keeps only the newest N backups', async () => {
    const src = makeSqliteFile(); const out = path.join(dir, 'ret');
    for (let i = 0; i < 4; i++) { await backup({ source: { sqlitePath: src }, outDir: out, keep: 2 }); await new Promise((r) => setTimeout(r, 5)); }
    expect(fs.readdirSync(out).filter((f) => f.endsWith('.sqlite'))).toHaveLength(2);
    expect(fs.readdirSync(out).filter((f) => f.endsWith('.json'))).toHaveLength(2);
  });

  test('in-memory databases cannot be backed up (explicit error, not an empty file)', async () => {
    await expect(backup({ source: { sqlitePath: ':memory:' }, outDir: dir })).rejects.toThrow(/in-memory/);
  });
});

(pg ? describe : describe.skip)('PostgreSQL backup and restore (pg_dump / pg_restore)', () => {
  test('dump → restore into a fresh database reproduces schema and data', async () => {
    await initSchema();
    await db.run("INSERT INTO users (username, email, password, role) VALUES ('bk_user', 'bk@example.com', 'h', 'analyst') ON CONFLICT DO NOTHING");
    const { file, manifest } = await backup({ source: { databaseUrl: process.env.DATABASE_URL }, outDir: path.join(dir, 'pg') });
    expect(manifest.migrations.length).toBeGreaterThan(0);

    const u = new URL(process.env.DATABASE_URL);
    const adminEnv = { ...process.env, PGHOST: u.hostname, PGPORT: u.port, PGUSER: decodeURIComponent(u.username) };
    const psql = (sql, dbn = 'postgres') => spawnSync('psql', ['-X', '-q', '-d', dbn, '-c', sql], { env: adminEnv, encoding: 'utf8' });
    psql('DROP DATABASE IF EXISTS fg_restore'); expect(psql('CREATE DATABASE fg_restore').status).toBe(0);
    const target = `${u.protocol}//${u.username}@${u.host}/fg_restore`;

    await expect(restore({ file, target: { databaseUrl: target } })).rejects.toThrow(/confirm/);
    const r = await restore({ file, target: { databaseUrl: target }, confirm: true });
    expect(r.verified).toBe(true);
    const row = spawnSync('psql', ['-X', '-A', '-t', '-d', 'fg_restore', '-c', "SELECT email FROM users WHERE username='bk_user'"], { env: adminEnv, encoding: 'utf8' }).stdout.trim();
    expect(row).toBe('bk@example.com');
    psql('DROP DATABASE fg_restore');
  });

  test('a corrupted dump is refused before pg_restore runs', async () => {
    const { file } = await backup({ source: { databaseUrl: process.env.DATABASE_URL }, outDir: path.join(dir, 'pg2') });
    const buf = fs.readFileSync(file); buf[Math.floor(buf.length / 2)] ^= 0xff; fs.writeFileSync(file, buf);
    await expect(restore({ file, target: { databaseUrl: process.env.DATABASE_URL }, confirm: true })).rejects.toThrow(/checksum/);
  });
});
