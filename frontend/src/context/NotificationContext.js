import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { subscribeApiNotices } from '../utils/apiError';

/**
 * App-wide toasts. Two sources: components call notify()/success()/error(), and the shared axios interceptor emits
 * notices for failures no single page owns (session expiry, rate limits, outages). Identical messages inside a short
 * window are collapsed, so a dashboard whose six requests all hit an outage shows one toast, not six.
 */
const NotificationContext = createContext(null);
const DEDUPE_MS = 4000;
const LIFETIME = { success: 4000, info: 5000, warning: 7000, error: 8000 };
const ICON = { success: CheckCircle2, info: Info, warning: AlertCircle, error: AlertCircle };
const TONE = {
  success: 'border-green-500/40 bg-green-500/10 text-green-200',
  info: 'border-blue-500/40 bg-blue-500/10 text-blue-200',
  warning: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-200',
  error: 'border-red-500/40 bg-red-500/10 text-red-200',
};

export function NotificationProvider({ children }) {
  const [items, setItems] = useState([]);
  const seen = useRef(new Map());
  const nextId = useRef(1);

  const dismiss = useCallback((id) => setItems((cur) => cur.filter((i) => i.id !== id)), []);

  const notify = useCallback(({ kind = 'info', message, action }) => {
    if (!message) return;
    const now = Date.now();
    const key = `${kind}:${message}`;
    if (now - (seen.current.get(key) || 0) < DEDUPE_MS) return;
    seen.current.set(key, now);
    const id = nextId.current++;
    setItems((cur) => [...cur.slice(-3), { id, kind, message, action }]);
    setTimeout(() => dismiss(id), LIFETIME[kind] || 5000);
  }, [dismiss]);

  useEffect(() => subscribeApiNotices(notify), [notify]);

  const api = useMemo(() => ({
    notify,
    success: (message) => notify({ kind: 'success', message }),
    error: (message) => notify({ kind: 'error', message }),
    info: (message) => notify({ kind: 'info', message }),
    warning: (message) => notify({ kind: 'warning', message }),
  }), [notify]);

  return (
    <NotificationContext.Provider value={api}>
      {children}
      {/* role=status/alert regions are announced by screen readers without stealing focus */}
      <div className="fixed bottom-4 right-4 z-[100] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite" aria-atomic="false">
        {items.map((i) => {
          const Icon = ICON[i.kind] || Info;
          return (
            <div key={i.id} role={i.kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg backdrop-blur ${TONE[i.kind] || TONE.info}`}>
              <Icon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <p className="flex-1">{i.message}</p>
              {i.action && <button type="button" className="underline" onClick={() => { i.action.onClick(); dismiss(i.id); }}>{i.action.label}</button>}
              <button type="button" aria-label="Dismiss notification" className="opacity-70 hover:opacity-100" onClick={() => dismiss(i.id)}><X size={14} /></button>
            </div>
          );
        })}
      </div>
    </NotificationContext.Provider>
  );
}

const NOOP = { notify() {}, success() {}, error() {}, info() {}, warning() {} };
/** Safe outside a provider (unit tests render components in isolation). */
export const useNotifications = () => useContext(NotificationContext) || NOOP;
