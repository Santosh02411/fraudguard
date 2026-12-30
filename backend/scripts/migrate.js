#!/usr/bin/env node
/** Usage: node scripts/migrate.js [--status | --dry-run]   (npm run migrate) */
const migrator = require('../config/migrator');
const db = require('../config/database');

(async () => {
  const arg = process.argv[2];
  try {
    if (arg === '--status') {
      const s = await migrator.status();
      console.log(JSON.stringify(s, null, 2));
    } else {
      const r = await migrator.migrate({ dryRun: arg === '--dry-run' });
      console.log(r.ran.length ? `${arg === '--dry-run' ? 'Would apply' : 'Applied'}: ${r.ran.map((m) => `${m.version} ${m.name}`).join(', ')}` : 'Database is up to date');
    }
    await db.close();
  } catch (err) {
    console.error(`Migration failed: ${err.message}`);
    process.exitCode = 1;
    try { await db.close(); } catch { /* ignore */ }
  }
})();
