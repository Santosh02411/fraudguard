/**
 * One place for export limits. An export that silently stops at the cap looks complete to the person holding the file,
 * which is how partial evidence ends up in a dispute pack. Every export therefore asks for CAP + 1 rows, trims to the
 * cap, and says so in headers (CSV) or a `truncated` field (JSON). CORS exposes the headers to the browser client.
 */
const config = require('../config/env');

const exportCap = () => config.exportRowCap || 10000;
const LIST_ROW_CAP = 1000;

/** Rows to request from a repository: one more than the cap, so truncation is detectable without a count query. */
const probeLimit = (cap = exportCap()) => cap + 1;

function applyCap(rows, cap = exportCap()) {
  const truncated = rows.length > cap;
  return { rows: truncated ? rows.slice(0, cap) : rows, truncated, cap };
}

function setExportHeaders(res, { rows, truncated, cap }) {
  res.setHeader('X-Export-Row-Count', String(rows.length));
  res.setHeader('X-Export-Row-Cap', String(cap));
  res.setHeader('X-Export-Truncated', truncated ? 'true' : 'false');
}

module.exports = { exportCap, LIST_ROW_CAP, probeLimit, applyCap, setExportHeaders };
