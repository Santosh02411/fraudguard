import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../context/AuthContext';
import { LoadingState, ErrorState } from '../ui/States';

const pct = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
const W = 640; const H = 170; const PAD = { l: 36, r: 12, t: 12, b: 22 };

/** One series over recorded runs. A run without enough labels is a GAP (null), never a zero; hollow points = very few reviews. */
function HistoryChart({ rows, field, label, color }) {
  const xs = rows.map((_, i) => PAD.l + (rows.length < 2 ? (W - PAD.l - PAD.r) / 2 : (i * (W - PAD.l - PAD.r)) / (rows.length - 1)));
  const y = (v) => PAD.t + (1 - v) * (H - PAD.t - PAD.b);
  const pts = rows.map((r, i) => (r[field] === null || r[field] === undefined ? null : [xs[i], y(r[field])]));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} history`} className="w-full" data-testid={`history-${field}`}>
      {[0, 0.5, 1].map((g) => <g key={g}><line x1={PAD.l} x2={W - PAD.r} y1={y(g)} y2={y(g)} stroke="#ffffff14" /><text x={PAD.l - 6} y={y(g) + 3} textAnchor="end" fontSize="9" fill="#9ca3af">{Math.round(g * 100)}%</text></g>)}
      {pts.map((p, i) => (p && pts[i + 1] ? <line key={`l${rows[i].id}`} x1={p[0]} y1={p[1]} x2={pts[i + 1][0]} y2={pts[i + 1][1]} stroke={color} strokeWidth="2" /> : null))}
      {pts.map((p, i) => (p ? <circle key={rows[i].id} cx={p[0]} cy={p[1]} r="3.5" fill={color}><title>{`${rows[i].created_at.slice(0, 16)}: ${pct(rows[i][field])} (${rows[i].reviewed} reviewed)`}</title></circle> : null))}
    </svg>
  );
}

export default function HistoryAndChallenger() {
  const [windowKey, setWindowKey] = useState('30d');
  const [version, setVersion] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hist, setHist] = useState(null);
  const [cmp, setCmp] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true); setError('');
    Promise.all([
      api.get('/model-monitoring/performance-history', { params: { window: windowKey, ...(version ? { version } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) } }),
      api.get('/model-monitoring/comparison'),
    ]).then(([h, c]) => { setHist(h.data); setCmp(c.data); })
      .catch((e) => setError(e.response?.data?.error || 'Failed to load history'))
      .finally(() => setLoading(false));
  }, [windowKey, version, from, to]);
  useEffect(() => { load(); }, [load]);

  if (loading) return <LoadingState label="Loading performance history..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  const rows = hist.history;
  const versions = [...new Set(rows.map((r) => r.model_version))];
  const ev = cmp?.evaluation;
  return (
    <div className="space-y-6 animate-page-in">
      <section aria-label="History filters" className="flex flex-wrap items-end gap-3 text-sm bg-[#111820] border border-white/10 rounded-xl p-3">
        <div><label htmlFor="ph-window" className="block text-xs text-gray-400">Metric window</label>
          <select id="ph-window" value={windowKey} onChange={(e) => setWindowKey(e.target.value)} className="bg-[#0a0f14] border border-white/20 rounded-lg px-2 py-1 text-white">{['7d', '30d', '90d'].map((w) => <option key={w}>{w}</option>)}</select></div>
        <div><label htmlFor="ph-version" className="block text-xs text-gray-400">Model version</label>
          <select id="ph-version" value={version} onChange={(e) => setVersion(e.target.value)} className="bg-[#0a0f14] border border-white/20 rounded-lg px-2 py-1 text-white"><option value="">All</option>{(version && !versions.includes(version) ? [version, ...versions] : versions).map((v) => <option key={v}>{v}</option>)}</select></div>
        <div><label htmlFor="ph-from" className="block text-xs text-gray-400">Recorded from</label><input id="ph-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="bg-[#0a0f14] border border-white/20 rounded-lg px-2 py-1 text-white" /></div>
        <div><label htmlFor="ph-to" className="block text-xs text-gray-400">Recorded to</label><input id="ph-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="bg-[#0a0f14] border border-white/20 rounded-lg px-2 py-1 text-white" /></div>
      </section>

      <section aria-label="Performance history" className="bg-[#111820] border border-white/10 rounded-xl p-4">
        <h2 className="text-white font-semibold">Performance over recorded runs</h2>
        <p className="text-xs text-gray-500 mb-3">{hist.interpretation}</p>
        {rows.length === 0 ? <p className="text-sm text-gray-500" data-testid="history-empty">No history recorded yet. Each monitoring run adds a row; run the monitor from the Health tab.</p> : (
          <>
            <div className="text-xs text-gray-400 mb-1"><span className="text-cyan-400">● precision</span> &nbsp; <span className="text-orange-400">● recall (est.)</span> &nbsp; gaps = not enough labels at that run</div>
            <HistoryChart rows={rows} field="precision" label="Precision" color="#22d3ee" />
            <HistoryChart rows={rows} field="recall_estimate" label="Recall (estimate)" color="#fb923c" />
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-gray-400 text-xs"><th className="p-2">Recorded</th><th>Version</th><th>Predictions</th><th>Confirmed</th><th>False pos.</th><th>Unreviewed</th><th>Precision</th><th>Recall (est.)</th><th>Brier</th></tr></thead>
                <tbody>
                  {[...rows].reverse().slice(0, 15).map((r) => (
                    <tr key={r.id} className="border-t border-white/5 text-gray-200">
                      <td className="p-2">{r.created_at.slice(0, 16).replace('T', ' ')}</td><td>{r.model_version}</td><td>{r.prediction_volume}</td><td>{r.confirmed_fraud}</td><td>{r.false_positives}</td><td>{r.unreviewed}</td>
                      <td>{r.labels_sufficient ? pct(r.precision) : <span className="text-xs text-yellow-400">too few labels</span>}</td><td>{r.labels_sufficient ? pct(r.recall_estimate) : '—'}</td><td>{r.brier === null ? '—' : r.brier.toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section aria-label="Incumbent vs challenger" className="bg-[#111820] border border-white/10 rounded-xl p-4" data-testid="challenger">
        <h2 className="text-white font-semibold mb-1">Incumbent vs challenger</h2>
        {cmp.status === 'no_challenger' && <p className="text-sm text-gray-400">{cmp.detail}</p>}
        {cmp.challenger && (
          <>
            <p className="text-sm text-gray-200">Incumbent <strong>{cmp.incumbent || 'unknown'}</strong> vs challenger <strong>{cmp.challenger}</strong> — status: <strong>{cmp.status}</strong></p>
            {cmp.shadow_status?.n_compared !== undefined && <p className="text-xs text-gray-400 mt-1">{cmp.shadow_status.n_compared} live transactions shadow-scored{cmp.shadow_status.risk_level_agreement_rate !== undefined ? ` · risk-level agreement ${pct(cmp.shadow_status.risk_level_agreement_rate)}` : ''}</p>}
            {ev?.detail && <p className="text-sm text-gray-400 mt-2">{ev.detail}</p>}
            {ev?.caveats?.length > 0 && <ul className="list-disc pl-5 text-xs text-gray-400 mt-2 space-y-1">{ev.caveats.map((c) => <li key={c}>{c}</li>)}</ul>}
          </>
        )}
        {cmp.note && <p className="text-xs text-gray-500 mt-2">{cmp.note}</p>}
      </section>
    </div>
  );
}
