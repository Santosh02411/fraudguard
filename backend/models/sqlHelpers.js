/**
 * Portable SQL fragments for behaviour that differs between SQLite and PostgreSQL.
 * See docs/DATABASE.md ("Dialect differences") for the full list.
 */

/** Case-insensitive "contains" match. Bare LIKE is case-insensitive on SQLite but case-sensitive on PostgreSQL. */
function containsCi(column, term) {
  const escaped = String(term).toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`);
  return { sql: `LOWER(${column}) LIKE ? ESCAPE '\\'`, param: `%${escaped}%` };
}

module.exports = { containsCi };
