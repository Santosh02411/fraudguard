/**
 * Turns whatever axios throws into one predictable shape, so pages stop writing
 * `err.response?.data?.error || 'Failed to load'` and every failure reads the same way.
 *
 *   kind: session | validation | forbidden | not_found | conflict | too_large | rate_limit | offline | outage | server | unknown
 *
 * The backend sends { error, code, details?, requestId }. We branch on `code`/status, never on message text.
 */
const MESSAGES = {
  session: 'Your session has expired. Please sign in again.',
  forbidden: "You don't have permission to do that.",
  not_found: "We couldn't find what you were looking for.",
  conflict: 'This was changed by someone else. Reload and try again.',
  too_large: 'That request is too large to send.',
  offline: "Can't reach the server. Check your connection and try again.",
  outage: 'The service is temporarily unavailable. Please try again in a moment.',
  server: 'Something went wrong on our side.',
};

export function describeError(err, fallback = 'Something went wrong.') {
  if (!err) return { kind: 'unknown', status: 0, message: fallback, retryable: false, fieldErrors: {} };
  const res = err.response;
  if (!res) {
    if (err.code === 'ERR_CANCELED') return { kind: 'unknown', status: 0, message: '', retryable: false, fieldErrors: {}, canceled: true };
    const offline = err.request || err.message === 'Network Error' || err.code === 'ECONNABORTED' || err.code === 'ERR_NETWORK';
    return { kind: offline ? 'offline' : 'unknown', status: 0, message: offline ? MESSAGES.offline : (err.message || fallback), retryable: !!offline, fieldErrors: {} };
  }
  const { status } = res;
  const data = res.data && typeof res.data === 'object' ? res.data : {};
  const code = data.code;
  const requestId = data.requestId || res.headers?.['x-request-id'];
  const serverMessage = typeof data.error === 'string' ? data.error : undefined;
  const base = { status, code, requestId, fieldErrors: {}, retryable: false };

  if (status === 401) return { ...base, kind: 'session', message: serverMessage && code !== 'UNAUTHORIZED' ? serverMessage : MESSAGES.session };
  if (status === 400 || status === 422 || code === 'VALIDATION_FAILED') {
    const fieldErrors = {};
    if (Array.isArray(data.details)) data.details.forEach((d) => { if (d && d.field && !fieldErrors[d.field]) fieldErrors[d.field] = d.message; });
    const first = Object.entries(fieldErrors)[0];
    const message = code === 'VALIDATION_FAILED' && first ? `${first[0]}: ${first[1]}` : (serverMessage || fallback);
    return { ...base, kind: 'validation', message, fieldErrors };
  }
  if (status === 403) return { ...base, kind: 'forbidden', message: serverMessage && code !== 'FORBIDDEN' ? serverMessage : MESSAGES.forbidden };
  if (status === 404) return { ...base, kind: 'not_found', message: serverMessage && code !== 'NOT_FOUND' ? serverMessage : MESSAGES.not_found };
  if (status === 409) return { ...base, kind: 'conflict', message: serverMessage || MESSAGES.conflict };
  if (status === 413) return { ...base, kind: 'too_large', message: MESSAGES.too_large };
  if (status === 429) {
    const header = Number(res.headers?.['retry-after']);
    const retryAfterSec = Number.isFinite(header) && header > 0 ? Math.ceil(header) : (Number(data.retryAfter) || undefined);
    const wait = retryAfterSec ? ` Try again in ${retryAfterSec}s.` : ' Please wait a moment and try again.';
    return { ...base, kind: 'rate_limit', message: `Too many requests.${wait}`, retryable: true, retryAfterSec };
  }
  if (status === 502 || status === 503 || status === 504) return { ...base, kind: 'outage', message: MESSAGES.outage, retryable: true };
  if (status >= 500) return { ...base, kind: 'server', message: `${MESSAGES.server}${requestId ? ` (ref ${requestId})` : ''}`, retryable: true };
  return { ...base, kind: 'unknown', message: serverMessage || fallback };
}

/** Message only — drop-in for the old `err.response?.data?.error || fallback` pattern. */
export const errorMessage = (err, fallback) => describeError(err, fallback).message;

// ---- notices raised by the shared axios interceptor (outside React) -------------------------------------------
const listeners = new Set();
export const subscribeApiNotices = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emitApiNotice = (notice) => listeners.forEach((fn) => fn(notice));
