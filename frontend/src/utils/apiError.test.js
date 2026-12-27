import { describeError, errorMessage, emitApiNotice, subscribeApiNotices } from './apiError';

const http = (status, data = {}, headers = {}) => ({ response: { status, data, headers } });

describe('describeError', () => {
  test('network failures are "offline" and retryable', () => {
    const d = describeError({ message: 'Network Error', request: {} });
    expect(d).toMatchObject({ kind: 'offline', retryable: true });
    expect(d.message).toMatch(/Can't reach the server/);
  });
  test('a cancelled request is silent', () => {
    expect(describeError({ code: 'ERR_CANCELED' })).toMatchObject({ canceled: true, message: '' });
  });
  test('401 -> session expired; the server\'s own specific message wins over the generic code', () => {
    expect(describeError(http(401, { code: 'UNAUTHORIZED', error: 'Unauthorized' }))).toMatchObject({ kind: 'session', message: expect.stringMatching(/session has expired/) });
    expect(describeError(http(401, { code: 'BAD_CREDENTIALS', error: 'Invalid username or password' })).message).toBe('Invalid username or password');
  });
  test('validation errors expose field messages by field name', () => {
    const d = describeError(http(400, { code: 'VALIDATION_FAILED', error: 'Validation failed', details: [{ field: 'amount', message: 'Must be positive' }, { field: 'amount', message: 'second' }, { field: 'merchant', message: 'Required' }] }));
    expect(d.kind).toBe('validation');
    expect(d.fieldErrors).toEqual({ amount: 'Must be positive', merchant: 'Required' });
    expect(d.message).toBe('amount: Must be positive');
  });
  test('a plain 400 keeps the server message', () => {
    expect(describeError(http(400, { error: 'Bad thing', code: 'BAD_REQUEST' }))).toMatchObject({ kind: 'validation', message: 'Bad thing' });
  });
  test('403, 404, 409, 413 map to their kinds', () => {
    expect(describeError(http(403, { code: 'FORBIDDEN', error: 'Forbidden' }))).toMatchObject({ kind: 'forbidden', message: expect.stringMatching(/permission/) });
    expect(describeError(http(404, { code: 'NOT_FOUND', error: 'Not found' })).kind).toBe('not_found');
    expect(describeError(http(409, { error: 'Version conflict' }))).toMatchObject({ kind: 'conflict', message: 'Version conflict' });
    expect(describeError(http(413, { code: 'PAYLOAD_TOO_LARGE' })).kind).toBe('too_large');
  });
  test('429 reads Retry-After and says how long to wait', () => {
    const d = describeError(http(429, { code: 'RATE_LIMITED' }, { 'retry-after': '12' }));
    expect(d).toMatchObject({ kind: 'rate_limit', retryable: true, retryAfterSec: 12 });
    expect(d.message).toMatch(/12s/);
    expect(describeError(http(429, {})).message).toMatch(/wait a moment/);
  });
  test('502/503/504 are an outage (retryable); other 5xx carry the request id for support', () => {
    for (const s of [502, 503, 504]) expect(describeError(http(s))).toMatchObject({ kind: 'outage', retryable: true });
    const d = describeError(http(500, { code: 'INTERNAL_ERROR', requestId: 'req-9' }));
    expect(d).toMatchObject({ kind: 'server', retryable: true, requestId: 'req-9' });
    expect(d.message).toMatch(/req-9/);
  });
  test('errorMessage is the drop-in string form, with a fallback', () => {
    expect(errorMessage(http(404, { code: 'NOT_FOUND' }))).toMatch(/couldn't find/);
    expect(errorMessage(null, 'Failed to load')).toBe('Failed to load');
  });
});

test('notices reach subscribers until they unsubscribe', () => {
  const fn = jest.fn();
  const off = subscribeApiNotices(fn);
  emitApiNotice({ kind: 'error', message: 'x' });
  off();
  emitApiNotice({ kind: 'error', message: 'y' });
  expect(fn).toHaveBeenCalledTimes(1);
  expect(fn).toHaveBeenCalledWith({ kind: 'error', message: 'x' });
});
