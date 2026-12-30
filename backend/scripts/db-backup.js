#!/usr/bin/env node
/** Usage: node scripts/db-backup.js [--out DIR] [--keep N]   (npm run db:backup)
 *  Uses DATABASE_URL (PostgreSQL) or SQLITE_PATH (default ./fraudguard.db). */
const path = require('path');
const { backup } = require('../ops/backup');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
(async () => {
  try {
    const source = process.env.DATABASE_URL ? { databaseUrl: process.env.DATABASE_URL } : { sqlitePath: process.env.SQLITE_PATH || path.join(__dirname, '..', 'fraudguard.db') };
    const r = await backup({ source, outDir: arg('--out', process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups')), keep: Number(arg('--keep', process.env.BACKUP_KEEP || 14)) });
    console.log(`Backup written: ${r.file} (${r.manifest.bytes} bytes, sha256 ${r.manifest.sha256.slice(0, 12)}…, migrations ${r.manifest.migrations.join(',') || 'none'})`);
  } catch (e) { console.error(`Backup failed: ${e.message}`); process.exit(1); }
})();
