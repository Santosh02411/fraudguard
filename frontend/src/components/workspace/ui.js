import React from 'react';
import { Info } from 'lucide-react';

export const PRIORITY_STYLE = {
  critical: 'bg-red-600/90 text-white',
  high: 'bg-orange-500/90 text-white',
  medium: 'bg-yellow-500/90 text-black',
  low: 'bg-gray-500/80 text-white',
};

/** 5 -> "5h", 52 -> "2d 4h", 0.4 -> "<1h". */
export function ageLabel(hours) {
  if (hours === null || hours === undefined || Number.isNaN(Number(hours))) return '—';
  const h = Number(hours);
  if (h < 1) return '<1h';
  if (h < 48) return `${Math.floor(h)}h`;
  const d = Math.floor(h / 24);
  const rest = Math.floor(h - d * 24);
  return rest ? `${d}d ${rest}h` : `${d}d`;
}

export function PriorityBadge({ priority }) {
  return <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide ${PRIORITY_STYLE[priority] || PRIORITY_STYLE.low}`}>{priority}</span>;
}

/**
 * What kind of statement is this? Keeps verified facts, deterministic rule output, model interpretations and
 * analyst heuristics visibly apart. The labels are deliberately plain words, not just colours.
 */
export const PROVENANCE = {
  recorded_fact: { label: 'Recorded fact', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
  derived_from_history: { label: 'Derived from history', cls: 'border-sky-500/40 bg-sky-500/10 text-sky-300' },
  rule_output: { label: 'Rule output', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300' },
  model_output: { label: 'Model interpretation', cls: 'border-purple-500/40 bg-purple-500/10 text-purple-300' },
  heuristic: { label: 'Analyst aid', cls: 'border-gray-500/40 bg-gray-500/10 text-gray-300' },
};

export function ProvenanceBadge({ kind, label }) {
  const p = PROVENANCE[kind] || PROVENANCE.heuristic;
  return <span className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide border rounded-full px-2 py-0.5 ${p.cls}`}>{label || p.label}</span>;
}

/** A titled panel that always says what kind of information it holds. */
export function Panel({ title, provenance, children, className = '', actions, id }) {
  const heading = id ? `${id}-h` : undefined;
  return (
    <section aria-labelledby={heading} className={`bg-[#111820] border border-white/10 rounded-xl ${className}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={heading} className="text-white font-semibold">{title}</h2>
          {provenance && <ProvenanceBadge kind={provenance.kind} label={provenance.label} />}
        </div>
        {actions}
      </header>
      {provenance?.note && <p className="px-4 sm:px-5 pt-1 text-xs text-gray-500 flex items-start gap-1.5"><Info size={12} className="mt-0.5 shrink-0" aria-hidden="true" />{provenance.note}</p>}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export const Caveat = ({ children }) => (
  <p className="text-xs text-amber-200/90 bg-amber-500/5 border border-amber-500/20 rounded-lg px-3 py-2">{children}</p>
);

export const fmtValue = (v) => {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return String(v);
};

/** Raw feature names are engineering identifiers; show a human label next to them. */
export const FEATURE_LABEL = {
  amount: 'Amount', category: 'Category', location: 'Location', card_type: 'Card type', hour: 'Hour of day (UTC)', day_of_week: 'Day of week',
  distance_from_home: 'Distance from home (km)', geo_distance_from_last_km: 'Distance from previous transaction (km)', time_since_last_transaction_minutes: 'Minutes since previous transaction',
  ratio_to_median_purchase_price: 'Amount ÷ account median', spending_zscore: 'Spending z-score', repeat_retailer: 'Repeat merchant', used_chip: 'Chip used',
  used_pin_number: 'PIN used', online_order: 'Online order', velocity_last_hour: 'Transactions in last hour', is_new_device: 'New device', ip_status: 'IP status',
};
export const featureLabel = (name) => FEATURE_LABEL[name] || name.replace(/_/g, ' ');
