import { parseTimestamp, formatDate, formatDateTime, formatTime, formatCurrency, formatNumber, formatPercent } from './format';

describe('parseTimestamp', () => {
  test('reads the backend\'s zone-less SQL timestamps as UTC, not local time', () => {
    expect(parseTimestamp('2026-10-01 12:00:00').toISOString()).toBe('2026-10-01T12:00:00.000Z');
    expect(parseTimestamp('2026-10-01 12:00').toISOString()).toBe('2026-10-01T12:00:00.000Z');
  });
  test('leaves ISO strings, numbers and Dates alone', () => {
    expect(parseTimestamp('2026-10-01T12:00:00Z').toISOString()).toBe('2026-10-01T12:00:00.000Z');
    expect(parseTimestamp('2026-10-01T17:30:00+05:30').toISOString()).toBe('2026-10-01T12:00:00.000Z');
    expect(parseTimestamp(0).getTime()).toBe(0);
    const d = new Date(5); expect(parseTimestamp(d)).toBe(d);
  });
  test('returns null for empty or invalid input', () => {
    for (const v of [null, undefined, '', 'not a date', {}, NaN]) expect(parseTimestamp(v)).toBeNull();
  });
});

describe('date formatting', () => {
  test('SQL and ISO spellings of the same instant render identically', () => {
    expect(formatDateTime('2026-10-01 12:00:00')).toBe(formatDateTime('2026-10-01T12:00:00Z'));
    expect(formatDate('2026-10-01 12:00:00')).toBe(formatDate('2026-10-01T12:00:00Z'));
    expect(formatTime('2026-10-01 12:00:00')).toBe(formatTime('2026-10-01T12:00:00Z'));
  });
  test('missing values show a placeholder, or the caller\'s own', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDate('garbage')).toBe('—');
    expect(formatDate(undefined, 'never')).toBe('never');
  });
  test('date output names the month, so 01/10 vs 10/01 can never be misread', () => {
    expect(formatDate('2026-10-01T12:00:00Z')).toMatch(/Oct/);
  });
});

describe('numbers and money', () => {
  test('currency: two decimals, thousands separators, negatives', () => {
    expect(formatCurrency(1234.5)).toBe('$1,234.50');
    expect(formatCurrency('99')).toBe('$99.00');
    expect(formatCurrency(0)).toBe('$0.00');
    expect(formatCurrency(1234.56, { decimals: 0 })).toBe('$1,235');
    expect(formatCurrency(-5)).toBe('-$5.00');
  });
  test('currency and numbers: bad input is a placeholder, never "$NaN"', () => {
    for (const v of [null, undefined, '', 'abc', NaN, Infinity]) { expect(formatCurrency(v)).toBe('—'); expect(formatNumber(v)).toBe('—'); }
  });
  test('numbers and percentages', () => {
    expect(formatNumber(12345)).toBe('12,345');
    expect(formatNumber(1.236, { decimals: 2 })).toBe('1.24');
    expect(formatPercent(0.1234)).toBe('12.3%');
    expect(formatPercent(12.34, { ratio: false })).toBe('12.3%');
    expect(formatPercent(null)).toBe('—');
  });
});
