/**
 * One place for how dates, money and numbers look. Pages used to call toLocaleString()/toFixed() by hand, which gave
 * three date styles and two currency styles, and mis-read the backend's timestamps: SQLite stores
 * "YYYY-MM-DD HH:MM:SS" in UTC with no zone marker, and `new Date()` treats that string as LOCAL time, shifting every
 * displayed time by the viewer's UTC offset. parseTimestamp fixes that once.
 */
const PLACEHOLDER = '—';
const SQL_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

export function parseTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  let d;
  if (value instanceof Date) d = value;
  else if (typeof value === 'number') d = new Date(value);
  else if (typeof value === 'string') d = new Date(SQL_UTC.test(value) ? `${value.replace(' ', 'T')}Z` : value);
  else return null;
  return Number.isNaN(d.getTime()) ? null : d;
}

const fmt = (value, options, empty = PLACEHOLDER) => {
  const d = parseTimestamp(value);
  return d ? new Intl.DateTimeFormat(undefined, options).format(d) : empty;
};

/** 1 Nov 2026 */
export const formatDate = (v, empty) => fmt(v, { year: 'numeric', month: 'short', day: 'numeric' }, empty);
/** 1 Nov 2026, 14:05 */
export const formatDateTime = (v, empty) => fmt(v, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }, empty);
/** 14:05 */
export const formatTime = (v, empty) => fmt(v, { hour: '2-digit', minute: '2-digit' }, empty);
/** Short axis label: Nov 1 */
export const formatDay = (v, empty) => fmt(v, { month: 'short', day: 'numeric' }, empty);

const toNumber = (n) => (n === null || n === undefined || n === '' ? NaN : Number(n));

/** $1,234.50 — always two decimals unless `decimals` says otherwise. */
export function formatCurrency(n, { currency = 'USD', decimals = 2, empty = PLACEHOLDER } = {}) {
  const v = toNumber(n);
  if (!Number.isFinite(v)) return empty;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v);
}

/** 12,345 */
export function formatNumber(n, { decimals = 0, empty = PLACEHOLDER } = {}) {
  const v = toNumber(n);
  if (!Number.isFinite(v)) return empty;
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v);
}

/** formatPercent(0.1234) -> 12.3%  (pass a ratio; pass { ratio: false } for values already in percent) */
export function formatPercent(n, { decimals = 1, ratio = true, empty = PLACEHOLDER } = {}) {
  const v = toNumber(n);
  if (!Number.isFinite(v)) return empty;
  return `${formatNumber(ratio ? v * 100 : v, { decimals })}%`;
}
