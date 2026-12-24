import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Accessible replacements for window.confirm / window.prompt.
 *   const { confirm, prompt } = useDialogs();
 *   if (await confirm({ title: 'Resolve 12 alerts?', body: '...', confirmLabel: 'Resolve', danger: true })) ...
 *   const reason = await prompt({ title: 'Why?', minLength: 5 });   // string, or null when cancelled
 * Modal semantics: role=dialog + aria-modal, focus moves in and returns on close, Escape cancels, Tab is trapped.
 * Outside a provider (isolated unit tests) it falls back to the browser's confirm/prompt so callers never break.
 */
const DialogContext = createContext(null);

const FALLBACK = {
  confirm: async ({ title, body }) => window.confirm([title, body].filter(Boolean).join('\n\n')),
  prompt: async ({ title, minLength = 0 }) => {
    const v = window.prompt(title);
    if (v === null) return null;
    return v.trim().length >= minLength ? v.trim() : null;
  },
};

function Modal({ spec, onClose }) {
  const ref = useRef(null);
  const [value, setValue] = useState(spec.defaultValue || '');
  const isPrompt = spec.kind === 'prompt';
  const trimmed = value.trim();
  const tooShort = isPrompt && trimmed.length < (spec.minLength || 0);

  useEffect(() => {
    const previous = document.activeElement;
    const node = ref.current;
    const first = node.querySelector('[data-autofocus]') || node.querySelector('button, textarea, input');
    first?.focus();
    return () => { if (previous && previous.focus) previous.focus(); };
  }, []);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(isPrompt ? null : false); return; }
    if (e.key !== 'Tab') return;
    const focusable = [...ref.current.querySelectorAll('button:not([disabled]), textarea, input, [href]')];
    if (!focusable.length) return;
    const [a, z] = [focusable[0], focusable[focusable.length - 1]];
    if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
  };

  const submit = (e) => {
    e.preventDefault();
    if (isPrompt) { if (!tooShort) onClose(trimmed); } else onClose(true);
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(isPrompt ? null : false); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby={spec.body ? 'dlg-body' : undefined} onKeyDown={onKeyDown}
        className="w-full max-w-md rounded-xl border border-white/10 bg-gray-900 p-5 shadow-2xl">
       <form onSubmit={submit}>
        <h2 id="dlg-title" className="text-lg font-semibold text-white">{spec.title}</h2>
        {spec.body && <p id="dlg-body" className="mt-2 text-sm text-gray-300">{spec.body}</p>}
        {isPrompt && (
          <div className="mt-3">
            <label htmlFor="dlg-input" className="sr-only">{spec.label || spec.title}</label>
            <textarea id="dlg-input" data-autofocus rows={3} value={value} onChange={(e) => setValue(e.target.value)} placeholder={spec.placeholder}
              className="w-full rounded-lg border border-white/10 bg-white/5 p-2 text-sm text-white" />
            {spec.minLength > 0 && <p className={`mt-1 text-xs ${tooShort ? 'text-yellow-300' : 'text-gray-500'}`}>At least {spec.minLength} characters ({trimmed.length}/{spec.minLength}).</p>}
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => onClose(isPrompt ? null : false)} className="rounded-lg bg-white/5 px-4 py-2 text-sm text-gray-200 hover:bg-white/10">{spec.cancelLabel || 'Cancel'}</button>
          <button type="submit" disabled={tooShort} data-autofocus={!isPrompt && !spec.danger ? true : undefined}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40 ${spec.danger ? 'bg-red-600 hover:bg-red-500' : 'bg-purple-600 hover:bg-purple-500'}`}>
            {spec.confirmLabel || (isPrompt ? 'Submit' : 'Confirm')}
          </button>
        </div>
       </form>
      </div>
    </div>
  );
}

export function DialogProvider({ children }) {
  const [spec, setSpec] = useState(null);
  const resolver = useRef(null);

  const open = useCallback((s) => new Promise((resolve) => { resolver.current = resolve; setSpec(s); }), []);
  const close = useCallback((result) => { const r = resolver.current; resolver.current = null; setSpec(null); if (r) r(result); }, []);

  const api = useMemo(() => ({
    confirm: (o) => open({ ...o, kind: 'confirm' }),
    prompt: (o) => open({ ...o, kind: 'prompt' }),
  }), [open]);

  return (
    <DialogContext.Provider value={api}>
      {children}
      {spec && <Modal key={spec.title} spec={spec} onClose={close} />}
    </DialogContext.Provider>
  );
}

export const useDialogs = () => useContext(DialogContext) || FALLBACK;
