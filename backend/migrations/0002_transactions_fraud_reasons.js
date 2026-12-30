/**
 * Found by the migration parity test: SQLite databases created before
 * transactions.fraud_reasons existed were never upgraded (the old startup
 * adjustments missed it), so alert queries selecting it failed there while a
 * fresh database worked. Adds it where missing; no-op elsewhere.
 */
module.exports = {
  name: 'transactions_fraud_reasons',
  async up(db) {
    if (db.dialect === 'postgres') {
      await db.exec("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS fraud_reasons TEXT DEFAULT '[]'");
      return;
    }
    const cols = (await db.all('PRAGMA table_info(transactions)')).map((c) => c.name);
    if (!cols.includes('fraud_reasons')) await db.exec("ALTER TABLE transactions ADD COLUMN fraud_reasons TEXT DEFAULT '[]'");
  },
};
