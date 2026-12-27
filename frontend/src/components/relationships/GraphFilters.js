import React from 'react';

export const NODE_TYPES = [['account', 'Accounts'], ['ip', 'IP addresses'], ['device', 'Devices'], ['merchant', 'Merchants'], ['transaction', 'Transactions'], ['case', 'Cases']];
export const REL_TYPES = [['uses', 'Uses identifier'], ['strong_link', 'Suspected link'], ['weak_lead', 'Weak lead'], ['purchased_at', 'Purchased at'], ['made_by', 'Made by'], ['contains', 'Case contains'], ['investigated_in', 'In case']];
export const EMPTY_FILTERS = { types: [], relTypes: [], minRisk: '', from: '', to: '', caseStatus: '', depth: 1 };

/** Turns UI filter state into API params; empty values are omitted so the default request stays small. */
export function filterParams(f) {
  const p = {};
  if (f.types.length && f.types.length < NODE_TYPES.length) p.types = ['account', ...f.types.filter((t) => t !== 'account')].join(',');
  if (f.relTypes.length && f.relTypes.length < REL_TYPES.length) p.relTypes = f.relTypes.join(',');
  if (f.minRisk) p.minRisk = f.minRisk;
  if (f.from) p.from = f.from;
  if (f.to) p.to = f.to;
  if (f.caseStatus) p.caseStatus = f.caseStatus;
  return p;
}
export const activeCount = (f) => Object.keys(filterParams(f)).length + (f.depth !== 1 ? 1 : 0);

function Group({ legend, items, value, onChange }) {
  return (
    <fieldset className="min-w-0">
      <legend className="text-xs text-gray-400 mb-1">{legend}</legend>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {items.map(([k, label]) => {
          const checked = value.length === 0 || value.includes(k);
          return (
            <label key={k} className="inline-flex items-center gap-1.5 text-sm text-gray-200">
              <input type="checkbox" checked={checked} onChange={() => {
                const all = items.map(([x]) => x); const cur = value.length === 0 ? all : value;
                const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
                onChange(next.length === all.length ? [] : next);
              }} /> {label}
            </label>);
        })}
      </div>
    </fieldset>
  );
}

export default function GraphFilters({ value, onChange, hidden }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const input = 'bg-[#0a0f14] border border-white/20 rounded-lg px-2 py-1 text-sm text-white';
  const bad = value.from && value.to && value.from > value.to;
  return (
    <form aria-label="Graph filters" className="space-y-3 rounded-xl border border-white/10 bg-[#111820] p-3" onSubmit={(e) => e.preventDefault()}>
      <div className="grid md:grid-cols-2 gap-3">
        <Group legend="Show node types (accounts are always shown)" items={NODE_TYPES.filter(([k]) => k !== 'account')} value={value.types.filter((t) => t !== 'account')} onChange={(types) => set({ types })} />
        <Group legend="Relationship types" items={REL_TYPES} value={value.relTypes} onChange={(relTypes) => set({ relTypes })} />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-gray-400 flex flex-col gap-1">Minimum risk
          <select className={input} value={value.minRisk} onChange={(e) => set({ minRisk: e.target.value })}><option value="">Any</option><option value="medium">Medium or higher</option><option value="high">High only</option></select></label>
        <label className="text-xs text-gray-400 flex flex-col gap-1">Transactions from
          <input type="date" className={input} value={value.from} max={value.to || undefined} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="text-xs text-gray-400 flex flex-col gap-1">to
          <input type="date" className={input} value={value.to} min={value.from || undefined} onChange={(e) => set({ to: e.target.value })} /></label>
        <label className="text-xs text-gray-400 flex flex-col gap-1">Investigation status
          <select className={input} value={value.caseStatus} onChange={(e) => set({ caseStatus: e.target.value })}><option value="">Any</option><option value="open">In an open case</option><option value="closed">In a closed case</option><option value="none">Not in any case</option></select></label>
        <label className="text-xs text-gray-400 flex flex-col gap-1">Hops
          <select className={input} value={value.depth} onChange={(e) => set({ depth: Number(e.target.value) })}><option value={1}>1</option><option value={2}>2</option></select></label>
        <button type="button" className="text-sm text-gray-400 underline pb-1" onClick={() => onChange(EMPTY_FILTERS)} disabled={activeCount(value) === 0}>Reset filters</button>
      </div>
      {bad && <p role="alert" className="text-xs text-red-400">The start date is after the end date.</p>}
      {hidden && Object.values(hidden).some(Boolean) && (
        <p className="text-xs text-gray-500">Filters are hiding {[['by_type', 'by node type'], ['by_risk', 'by risk'], ['by_time', 'by time range'], ['by_case_status', 'by case status']].filter(([k]) => hidden[k]).map(([k, l]) => `${hidden[k]} ${l}`).join(', ')}.</p>)}
    </form>
  );
}
