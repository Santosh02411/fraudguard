/**
 * Database backup / restore / verification for SQLite and PostgreSQL.
 *
 * Every backup is a data file plus a JSON manifest (sha256, size, dialect, applied
 * migrations, per-table row counts). A restore refuses a file whose checksum does
 * not match its manifest, and verifies the restored database against the manifest.
 * Postgres credentials are passed via PG* environment variables, never argv.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function pgEnv(url) {
  const u = new URL(url);
  const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGDATABASE: u.pathname.slice(1) };
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  const ssl = u.searchParams.get('sslmode'); if (ssl) env.PGSSLMODE = ssl;
  return env;
}
function run(cmd, args, env) {
  const r = spawnSync(cmd, args, { env, encoding: 'utf8' });
  if (r.error) throw new Error(`${cmd} could not be started: ${r.error.message} (install the PostgreSQL client tools)`);
  if (r.status !== 0) throw new Error(`${cmd} failed: ${(r.stderr || '').trim().slice(0, 500)}`);
  return r.stdout;
}

const SQLITE_TABLES = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name";

function sqliteInspect(file) {
  const Database = require('better-sqlite3');
  const d = new Database(file, { readonly: true });
  try {
    const integrity = d.pragma('integrity_check', { simple: true });
    const counts = {};
    for (const { name } of d.prepare(SQLITE_TABLES).all()) counts[name] = d.prepare(`SELECT COUNT(*) AS c FROM "${name}"`).get().c;
    const migrations = counts.schema_migrations === undefined ? [] : d.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map((r) => r.version);
    return { integrity, counts, migrations };
  } finally { d.close(); }
}

function pgInspect(url) {
  const env = pgEnv(url);
  const q = (sql) => run('psql', ['-X', '-A', '-t', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-c', sql], env).trim();
  const tables = q("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1").split('\n').filter(Boolean);
  const counts = {};
  for (const t of tables) counts[t] = Number(q(`SELECT COUNT(*) FROM "${t}"`));
  const migrations = counts.schema_migrations === undefined ? [] : q('SELECT version FROM schema_migrations ORDER BY 1').split('\n').filter(Boolean).map(Number);
  return { integrity: 'ok', counts, migrations };
}

/** Create a verified backup. `source` is {sqlitePath} or {databaseUrl}. */
async function backup({ source, outDir, keep = 14 }) {
  fs.mkdirSync(outDir, { recursive: true });
  const dialect = source.databaseUrl ? 'postgres' : 'sqlite';
  const base = `fraudguard-${dialect}-${stamp()}`;
  const file = path.join(outDir, `${base}.${dialect === 'sqlite' ? 'sqlite' : 'dump'}`);
  let info;
  if (dialect === 'sqlite') {
    if (!source.sqlitePath || source.sqlitePath === ':memory:') throw new Error('Cannot back up an in-memory database');
    const Database = require('better-sqlite3');
    const src = new Database(source.sqlitePath, { readonly: true });
    try { await src.backup(file); } finally { src.close(); } // online, consistent snapshot; safe while the app is writing
    info = sqliteInspect(file);
  } else {
    run('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${file}`], pgEnv(source.databaseUrl));
    info = pgInspect(source.databaseUrl);
  }
  if (info.integrity !== 'ok') { fs.rmSync(file, { force: true }); throw new Error(`Backup failed integrity check: ${info.integrity}`); }
  const manifest = { file: path.basename(file), dialect, createdAt: new Date().toISOString(), bytes: fs.statSync(file).size, sha256: sha256(file), migrations: info.migrations, rowCounts: info.counts };
  fs.writeFileSync(`${file}.json`, JSON.stringify(manifest, null, 2));
  prune(outDir, dialect, keep);
  return { file, manifest };
}

function prune(dir, dialect, keep) {
  const mans = fs.readdirSync(dir).filter((f) => f.startsWith(`fraudguard-${dialect}-`) && f.endsWith('.json')).sort();
  for (const m of mans.slice(0, Math.max(0, mans.length - keep))) {
    fs.rmSync(path.join(dir, m), { force: true });
    fs.rmSync(path.join(dir, m.replace(/\.json$/, '')), { force: true });
  }
}

function readManifest(file) {
  const mf = `${file}.json`;
  if (!fs.existsSync(mf)) throw new Error(`Manifest ${mf} is missing; refusing to restore an unverifiable backup`);
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (sha256(file) !== m.sha256) throw new Error('Backup checksum does not match its manifest (corrupt or tampered); refusing to restore');
  return m;
}

function diffCounts(expected, actual) {
  const bad = [];
  for (const [t, c] of Object.entries(expected)) if (actual[t] !== c) bad.push(`${t}: backup ${c}, restored ${actual[t]}`);
  return bad;
}

/**
 * Restore into a target. SQLite: `target.sqlitePath` must not exist (or pass overwrite).
 * Postgres: `target.databaseUrl`, requires confirm=true and replaces existing objects.
 */
async function restore({ file, target, overwrite = false, confirm = false }) {
  const m = readManifest(file);
  if (m.dialect === 'sqlite') {
    if (!target.sqlitePath) throw new Error('A SQLite backup needs a sqlitePath target');
    if (fs.existsSync(target.sqlitePath) && !overwrite) throw new Error(`${target.sqlitePath} exists; pass overwrite to replace it`);
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(target.sqlitePath + ext, { force: true });
    fs.copyFileSync(file, target.sqlitePath);
  } else {
    if (!target.databaseUrl) throw new Error('A PostgreSQL backup needs a databaseUrl target');
    if (!confirm) throw new Error('Restoring into PostgreSQL replaces existing objects; pass confirm to proceed');
    run('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', `--dbname=${pgEnv(target.databaseUrl).PGDATABASE}`, file], pgEnv(target.databaseUrl));
  }
  const info = m.dialect === 'sqlite' ? sqliteInspect(target.sqlitePath) : pgInspect(target.databaseUrl);
  const problems = [];
  if (info.integrity !== 'ok') problems.push(`integrity_check: ${info.integrity}`);
  problems.push(...diffCounts(m.rowCounts, info.counts));
  if (JSON.stringify(info.migrations) !== JSON.stringify(m.migrations)) problems.push('applied migrations differ from backup');
  if (problems.length) throw new Error(`Restore verification failed: ${problems.join('; ')}`);
  return { verified: true, tables: Object.keys(info.counts).length, migrations: info.migrations };
}

/** Verify a backup file without restoring (checksum + manifest). For scheduled checks. */
function verifyBackup(file) {
  const m = readManifest(file);
  if (m.dialect === 'sqlite') {
    const info = sqliteInspect(file);
    if (info.integrity !== 'ok') throw new Error(`integrity_check: ${info.integrity}`);
    const bad = diffCounts(m.rowCounts, info.counts);
    if (bad.length) throw new Error(bad.join('; '));
  }
  return m;
}

module.exports = { backup, restore, verifyBackup, readManifest, pgEnv };
