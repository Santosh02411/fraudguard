/**
 * Versioned schema migrations (SQLite and PostgreSQL).
 *
 *  - Files in migrations/ named NNNN_snake_name.js, exporting { name?, up(db) }.
 *    Numbers are contiguous from 0001; `up` branches on db.dialect when SQL differs.
 *  - Applied versions are recorded in schema_migrations with the sha256 of the
 *    file. An applied migration whose file later changes is a hard error: fix
 *    forward with a new migration, never edit history.
 *  - Each migration and its bookkeeping row commit in ONE transaction (DDL is
 *    transactional in both SQLite and PostgreSQL), so a failure leaves the
 *    database at the previous version. Postgres takes an advisory lock so
 *    concurrently starting instances apply a migration once; SQLite's
 *    BEGIN IMMEDIATE gives the same guarantee.
 *  - A database that has versions this code does not know (a rollback of the
 *    app after a newer deploy) is refused rather than run on a schema it
 *    cannot vouch for.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./database');
const logger = require('./logger');

const DEFAULT_DIR = path.join(__dirname, '..', 'migrations');
const FILE_RE = /^(\d{4})_([a-z0-9_]+)\.js$/;
const PG_LOCK_KEY = 7_262_002; // arbitrary, unique to this app's migrator

class MigrationError extends Error {}

function load(dir = DEFAULT_DIR) {
  const out = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.js')) continue;
    const m = FILE_RE.exec(file);
    if (!m) throw new MigrationError(`Migration file "${file}" must be named NNNN_snake_name.js`);
    const mod = require(path.join(dir, file));
    if (typeof mod.up !== 'function') throw new MigrationError(`Migration ${file} must export up()`);
    out.push({
      version: Number(m[1]),
      name: mod.name || m[2],
      file,
      up: mod.up,
      checksum: crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex'),
    });
  }
  out.forEach((mig, i) => {
    if (mig.version !== i + 1) throw new MigrationError(`Migration numbering must be contiguous from 0001: expected ${String(i + 1).padStart(4, '0')}, found ${mig.file}`);
  });
  return out;
}

async function ensureTable() {
  // CREATE TABLE IF NOT EXISTS is not safe against concurrent creators on PostgreSQL (pg_type unique violation when
  // several instances boot together), so creation happens under the same advisory lock as migrations.
  await db.transaction(async () => {
    if (db.dialect === 'postgres') await db.get('SELECT pg_advisory_xact_lock(?)', [PG_LOCK_KEY]);
    await createTable();
  });
}

async function createTable() {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    execution_ms INTEGER NOT NULL DEFAULT 0
  )`);
}

async function applied() {
  await ensureTable();
  return db.all('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version');
}

function verifyHistory(known, rows) {
  const byVersion = new Map(known.map((m) => [m.version, m]));
  for (const row of rows) {
    const mig = byVersion.get(row.version);
    if (!mig) throw new MigrationError(`Database is at migration ${row.version} (${row.name}) which this code does not contain; refusing to run an older release against a newer schema`);
    if (mig.checksum !== row.checksum) throw new MigrationError(`Migration ${mig.file} was modified after being applied (checksum mismatch); add a new migration instead of editing an applied one`);
  }
}

async function status(dir = DEFAULT_DIR) {
  const known = load(dir);
  const rows = await applied();
  verifyHistory(known, rows);
  const done = new Set(rows.map((r) => r.version));
  return { applied: rows, pending: known.filter((m) => !done.has(m.version)).map(({ version, name }) => ({ version, name })) };
}

async function migrate({ dir = DEFAULT_DIR, dryRun = false } = {}) {
  const known = load(dir);
  await ensureTable();
  const ran = [];
  for (const mig of known) {
    // Re-read inside the transaction: another instance may have applied it while we waited for the lock.
    // eslint-disable-next-line no-await-in-loop
    const didRun = await db.transaction(async () => {
      if (db.dialect === 'postgres') await db.get('SELECT pg_advisory_xact_lock(?)', [PG_LOCK_KEY]);
      const rows = await db.all('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version');
      verifyHistory(known, rows);
      if (rows.some((r) => r.version === mig.version)) return false;
      if (dryRun) return true;
      const started = Date.now();
      await mig.up(db);
      await db.run('INSERT INTO schema_migrations (version, name, checksum, applied_at, execution_ms) VALUES (?, ?, ?, ?, ?)',
        [mig.version, mig.name, mig.checksum, new Date().toISOString(), Date.now() - started]);
      return true;
    });
    if (didRun) {
      ran.push({ version: mig.version, name: mig.name });
      logger.info(dryRun ? 'Migration pending' : 'Migration applied', { version: mig.version, name: mig.name });
    }
  }
  return { ran };
}

/** For AUTO_MIGRATE=false deployments: fail fast unless the schema matches the code exactly. */
async function assertUpToDate(dir = DEFAULT_DIR) {
  const s = await status(dir);
  if (s.pending.length) throw new MigrationError(`Database has ${s.pending.length} pending migration(s) (next: ${s.pending[0].version} ${s.pending[0].name}); run "npm run migrate" before starting`);
}

module.exports = { migrate, status, assertUpToDate, load, MigrationError };
