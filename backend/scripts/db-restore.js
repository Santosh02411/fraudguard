#!/usr/bin/env node
/** Usage: node scripts/db-restore.js BACKUP_FILE [--target PATH_OR_URL] [--overwrite] [--confirm] [--verify-only]
 *  SQLite restores to --target (default: a new file next to the backup, never the live DB unless --overwrite).
 *  PostgreSQL restores into --target / DATABASE_URL and needs --confirm. */
const { restore, verifyBackup } = require('../ops/backup');
const a = process.argv.slice(2);
const flag = (n) => a.includes(n);
const val = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
(async () => {
  try {
    const file = a.find((x) => !x.startsWith('--') && x !== val('--target'));
    if (!file) throw new Error('Usage: db-restore.js BACKUP_FILE [--target X] [--overwrite] [--confirm] [--verify-only]');
    if (flag('--verify-only')) { const m = verifyBackup(file); console.log(`Backup OK: ${m.file}, ${Object.keys(m.rowCounts).length} tables, migrations ${m.migrations.join(',')}`); return; }
    const m = require('../ops/backup').readManifest(file);
    const t = val('--target') || process.env.DATABASE_URL;
    const target = m.dialect === 'postgres' ? { databaseUrl: t } : { sqlitePath: val('--target') || `${file}.restored.db` };
    const r = await restore({ file, target, overwrite: flag('--overwrite'), confirm: flag('--confirm') });
    console.log(`Restored and verified: ${r.tables} tables, migrations ${r.migrations.join(',')}`);
  } catch (e) { console.error(`Restore failed: ${e.message}`); process.exit(1); }
})();
