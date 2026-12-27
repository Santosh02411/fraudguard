import React, { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { GitCompare, ArrowLeft } from 'lucide-react';
import { api } from '../context/AuthContext';
import PageHeading from '../components/ui/PageHeading';
import { LoadingState, ErrorState, EmptyState } from '../components/ui/States';
import { formatCurrency, formatDateTime } from '../utils/format';
import { Panel, Caveat, fmtValue, featureLabel } from '../components/workspace/ui';

const OUTCOME = { confirmed_fraud: 'Confirmed fraud', false_positive: 'False positive', unreviewed: 'Unreviewed' };
const OUTCOME_CLS = { confirmed_fraud: 'text-red-300', false_positive: 'text-green-300', unreviewed: 'text-gray-300' };
const dash = (v) => (v === null || v === undefined ? '—' : v);
const yn = (v) => (v === null || v === undefined ? '—' : v ? 'yes' : 'no');

function Table({ caption, columns, rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead><tr className="text-left text-xs text-gray-400 border-b border-white/10">
          <th scope="col" className="py-2 pr-3 font-medium"><span className="sr-only">Measure</span></th>
          {columns.map((c) => (
            <th scope="col" key={c.id} className="py-2 px-3 font-medium align-bottom">
              <Link to={`/transactions/${c.id}/intelligence`} className="text-cyan-300 hover:underline">#{c.id}</Link>
              <div className={`text-xs ${OUTCOME_CLS[c.outcome]}`}>{OUTCOME[c.outcome]}</div>
            </th>))}
        </tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.label} className={`border-b border-white/5 last:border-0 ${r.differs ? 'bg-amber-500/5' : ''}`}>
            <th scope="row" className="py-1.5 pr-3 text-left font-normal text-gray-300">{r.label}{r.differs && <span className="sr-only"> (differs)</span>}</th>
            {r.values.map((v, i) => <td key={i} className="py-1.5 px-3 text-white tabular-nums">{v}</td>)}
          </tr>))}</tbody>
      </table>
    </div>
  );
}

export default function TransactionComparePage() {
  const [params] = useSearchParams();
  const ids = (params.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean);
  const key = ids.join(',');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (ids.length < 2) { setLoading(false); return; }
    setLoading(true); setError('');
    api.get('/workspace/transactions/compare', { params: { ids: key } })
      .then((r) => setData(r.data))
      .catch((e) => setError(e.response?.data?.error || 'Could not compare these transactions.'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const cols = data?.transactions || [];
  const differing = (data?.feature_rows || []).filter((r) => r.differs);
  const same = (data?.feature_rows || []).filter((r) => !r.differs);
  const facts = cols.length ? [
    { label: 'Amount', values: cols.map((c) => formatCurrency(c.facts.amount)) },
    { label: 'Merchant', values: cols.map((c) => c.facts.merchant) },
    { label: 'Category', values: cols.map((c) => dash(c.facts.category)) },
    { label: 'Location', values: cols.map((c) => dash(c.facts.location)) },
    { label: 'Account', values: cols.map((c) => c.username) },
    { label: 'Time', values: cols.map((c) => formatDateTime(c.created_at)) },
  ] : [];
  const decision = cols.length ? [
    { label: 'Score / risk', values: cols.map((c) => (c.score === null ? '—' : `${c.score} · ${c.risk_level}`)) },
    { label: 'Decided by', values: cols.map((c) => dash(c.decided_by)) },
    { label: 'Model version', values: cols.map((c) => dash(c.model_version)) },
    { label: 'Rule-set version', values: cols.map((c) => dash(c.ruleset_version)) },
    { label: 'Hard rules triggered', values: cols.map((c) => c.hard_rules) },
    { label: 'Snapshot', values: cols.map((c) => c.snapshot.replace('_', ' ')) },
  ] : [];
  const behaviour = cols.length ? [
    { label: 'Prior transactions', values: cols.map((c) => dash(c.behaviour.prior_transactions)) },
    { label: 'Amount vs account median', values: cols.map((c) => (c.behaviour.amount_ratio_to_median === null ? '—' : `${c.behaviour.amount_ratio_to_median}×`)) },
    { label: 'Amount z-score', values: cols.map((c) => dash(c.behaviour.amount_z)) },
    { label: 'Transactions in prior hour', values: cols.map((c) => dash(c.behaviour.last_hour)) },
    { label: 'Transactions in prior 24h', values: cols.map((c) => dash(c.behaviour.last_24h)) },
    { label: 'New device for account', values: cols.map((c) => yn(c.behaviour.new_device)) },
    { label: 'New location for account', values: cols.map((c) => yn(c.behaviour.new_location)) },
  ] : [];
  const featureRows = (list) => list.map((r) => ({ label: featureLabel(r.feature), differs: r.differs, values: r.values.map((v) => (v === null ? '—' : fmtValue(v))) }));

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
      <Link to="/transactions" className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-white"><ArrowLeft size={14} aria-hidden="true" /> Transactions</Link>
      <PageHeading icon={GitCompare} title="Compare transactions" subtitle="Side by side: recorded facts, the decision, behaviour against history and model inputs." />
      {ids.length < 2 ? <EmptyState title="Choose at least two transactions" subtitle="Select transactions on the Transactions page, or add some from a transaction's timeline." />
        : loading ? <LoadingState label="Comparing..." rows={4} />
        : error ? <ErrorState message={error} />
        : (
          <>
            {data.missing && <ErrorState message={`Transaction #${data.missing} was not found.`} />}
            {!data.missing && (
              <>
                {data.notes.map((n) => <Caveat key={n}>{n}</Caveat>)}
                <Panel id="cmp-facts" title="Recorded facts" provenance={{ kind: 'recorded_fact', label: 'Recorded fact' }}><Table caption="Recorded facts" columns={cols} rows={facts} /></Panel>
                <Panel id="cmp-decision" title="Decision" provenance={{ kind: 'rule_output', label: 'Rule and model output' }}><Table caption="Decision details" columns={cols} rows={decision} /></Panel>
                <Panel id="cmp-behaviour" title="Behaviour against each account's history" provenance={{ kind: 'derived_from_history', label: 'Derived from history' }}><Table caption="Behaviour against history" columns={cols} rows={behaviour} /></Panel>
                <Panel id="cmp-features" title="Model inputs" provenance={{ kind: 'recorded_fact', label: 'Recorded fact', note: 'Values captured at decision time. Highlighted rows differ between transactions; a difference is not an explanation.' }}>
                  {differing.length + same.length === 0 ? <p className="text-sm text-gray-400">No feature snapshots were captured for these transactions.</p>
                    : <Table caption="Model inputs" columns={cols} rows={[...featureRows(differing), ...featureRows(same)]} />}
                </Panel>
              </>)}
          </>)}
    </div>
  );
}
