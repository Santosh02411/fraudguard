# Database: migrations, dialects, backups, recovery

## Versioned migrations
- Files: `backend/migrations/NNNN_snake_name.js`, contiguous from `0001`, each exporting `up(db)` (branch on `db.dialect` where SQL differs).
- `0001_baseline` runs the frozen legacy schema (`applyBaselineSchema` in `config/schema.js`). It is idempotent, so it builds a fresh database **and adopts an existing one**. Never edit it; every later change is a new file.
- Applied versions are recorded in `schema_migrations` (version, name, sha256 of the file, time). Each migration and its row commit in one transaction (DDL is transactional on both engines), so a failure leaves the previous version. PostgreSQL takes an advisory lock so instances starting together apply a migration once.
- Refused at start: an applied file that was edited (checksum), and a database holding versions this code does not contain (an older release started against a newer schema).
- Commands (need the app's environment, e.g. `JWT_SECRET`): `npm run migrate`, `npm run migrate:status`, `node scripts/migrate.js --dry-run`.
- `AUTO_MIGRATE=true` (default) migrates at boot. `AUTO_MIGRATE=false` makes boot fail while migrations are pending; run `npm run migrate` as the release step. Production template defaults to `false`.
- Adding one: create `migrations/0003_what_it_does.js`, make it idempotent (`ADD COLUMN IF NOT EXISTS` / check `PRAGMA table_info` on SQLite), add a test, run the three Postgres suites. SQLite cannot drop or retype a column in place; use the create-copy-rename pattern.
- What the parity test found: `0002` adds `transactions.fraud_reasons`, which old SQLite files never received.
- Not covered: down-migrations. Recovery from a bad migration is restore-from-backup (below) or a forward fix.

## SQLite vs PostgreSQL (verified by `tests/integration/dialectParity.test.js`, both engines)
| Topic | SQLite | PostgreSQL | What the code does |
|---|---|---|---|
| Concurrent transactions | one connection; transactions serialised (`BEGIN IMMEDIATE`); outside statements wait | pooled connections, READ COMMITTED, row locks | no dirty reads on either; use atomic `UPDATE x = x + 1` or lock rows; keep transactions short |
| Statement error inside a transaction | transaction stays usable | transaction is aborted until rollback | never continue after a failed statement in a transaction |
| Nested `db.transaction` | joins outer | joins outer | inner failure rolls back everything |
| Bare `LIKE` | case-insensitive (ASCII) | case-sensitive | use `models/sqlHelpers.containsCi` (this fixed merchant search on PostgreSQL) |
| `ORDER BY` with NULLs | NULLs first ascending | NULLs last ascending | use `ORDER BY (col IS NULL), col` when order matters |
| Timestamps | stored as ISO text | text compared via `::timestamptz` | portable casts as in the services |
| Integer division | truncates | truncates | cast to float for fractions |
| `COUNT`/`SUM` | number | bigint may arrive as string | wrap in `Number()` |
| Unique violation | `SQLITE_CONSTRAINT*` | `23505` | `isUniqueViolation` |
| `ON CONFLICT DO NOTHING` | supported | supported | same SQL, 0 changes on conflict |
| Multi-statement `exec` | yes | simple-query protocol, yes | DDL only |
Limits: the two engines are not proven identical across every query in the app; the PostgreSQL suites in CI cover concurrency, realtime, governance, cases, migrations, parity and backup.

## Backups
- `npm run db:backup` (`scripts/db-backup.js`): SQLite via the online backup API (consistent while the app writes); PostgreSQL via `pg_dump --format=custom` (credentials through `PG*` variables, not argv). Writes `<file>` plus `<file>.json` (sha256, size, migrations, per-table row counts), checks integrity, prunes to `BACKUP_KEEP` (default 14).
- Schedule: `scripts/backup-cron.sh` (backup + immediate verification, non-zero exit on failure). Example crontab is in the script header.
- Backups hold customer data. Store them encrypted, off the database host, with restricted access, and apply the retention policy.
- Managed PostgreSQL (Render, RDS, Cloud SQL): also enable the provider's automated backups / point-in-time recovery; this tooling is the portable, independently testable copy.
- Tested: consistency under concurrent writes, tamper refusal, missing manifest refusal, no-overwrite, retention (SQLite); dump and restore into a fresh database with data check (PostgreSQL).

## Recovery runbook
1. Stop writes: scale the backend to zero (or put it in maintenance) so nothing writes while you restore.
2. Pick the newest backup that verifies: `node scripts/db-restore.js <file> --verify-only` (checksum, integrity, row counts).
3. Restore to a **new** target first.
   - SQLite: `node scripts/db-restore.js <file> --target /data/restored.db` (refuses to overwrite without `--overwrite`).
   - PostgreSQL: create an empty database, then `node scripts/db-restore.js <file> --target postgres://user:pass@host/db --confirm`.
   Restore verifies integrity, applied migrations and every table's row count against the manifest and fails loudly on a mismatch.
4. Check the restored database: `SQLITE_PATH=... npm run migrate:status` (or `DATABASE_URL=...`). Pending migrations are expected if the backup predates a release; apply with `npm run migrate`.
5. Point the backend at the restored database (swap `DATABASE_URL`/`SQLITE_PATH`), start it, run `npm run verify:deployment -- <url> --expect-env production`.
6. The ML service state is separate: registry, active-version pointer and `monitor.db` live on its volume; see `docs/ML_AND_DEPLOYMENT_HARDENING.md`. Restore that volume from its own snapshot.
7. Record what was lost: anything written after the backup's `createdAt` is gone (webhook outbox and audit rows included). Decide whether upstream systems must replay.
Recovery targets are whatever your schedule gives you: with daily backups the worst case is about 24 hours of data. Run a restore drill after each change to the process and at least quarterly.
