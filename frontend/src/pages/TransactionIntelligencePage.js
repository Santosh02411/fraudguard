import React, { useState, useEffect, useCallback } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { Microscope, GitCompare, ArrowLeft } from 'lucide-react';
import { api } from '../context/AuthContext';
import PageHeading from '../components/ui/PageHeading';
import { LoadingState, ErrorState } from '../components/ui/States';
import CreateCaseButton from '../components/cases/CreateCaseButton';
import { formatCurrency, formatDateTime } from '../utils/format';
import { Panel, Caveat, ProvenanceBadge, PROVENANCE } from '../components/workspace/ui';
import { DecisionPanel, MlPanel, RulesPanel, FallbackPanel, FeaturesPanel, BehaviourPanel, TimelinePanel } from '../components/workspace/IntelligenceSections';

const MAX_COMPARE = 4;

function SharedIdentifier({ label, info }) {
  if (!info) return <li className="text-sm text-gray-500">{label}: none recorded</li>;
  return (
    <li className="text-sm">
      <span className="text-gray-400">{label}:</span>{' '}
      {info.hub ? <span className="text-gray-300">shared infrastructure, not treated as a link</span>
        : info.other_accounts === 0 ? <span className="text-gray-300">not seen on other accounts</span>
        : <span className="text-gray-200">also seen on {info.other_accounts} other account{info.other_accounts === 1 ? '' : 's'}</span>}
      {!info.hub && info.accounts?.length > 0 && (
        <ul className="mt-1 ml-3 space-y-0.5">{info.accounts.map((a) => (
          <li key={a.user_id}><Link className="text-cyan-300 hover:underline" to={`/customer-profiles?user=${a.user_id}`}>{a.username}</Link> <span className="text-xs text-gray-500">· {a.transactions} txn</span></li>))}</ul>)}
      {info.note && <p className="text-xs text-gray-500 mt-0.5">{info.note}</p>}
    </li>
  );
}

function ContextSidebar({ view }) {
  const { links, transaction: t } = view;
  return (
    <aside aria-label="Related records" className="space-y-4">
      <Panel id="ctx" title="Related records" provenance={links.provenance}>
        <ul className="space-y-3 text-sm">
          <li><span className="text-gray-400">Alert:</span> {links.alert ? <Link className="text-cyan-300 hover:underline" to={`/alerts`}>#{links.alert.id}</Link> : <span className="text-gray-500">none</span>}
            {links.alert && <span className="text-gray-300"> · {links.alert.status}{links.alert.verdict ? ` · ${links.alert.verdict.replace('_', ' ')}` : ''}{links.alert.escalation_level ? ` · escalated L${links.alert.escalation_level}` : ''}{links.alert.assignee ? ` · ${links.alert.assignee}` : ' · unassigned'}</span>}</li>
          <li><span className="text-gray-400">Cases:</span> {links.cases.length ? links.cases.map((c, i) => <span key={c.id}>{i > 0 && ', '}<Link className="text-cyan-300 hover:underline" to={`/cases/${c.id}`}>#{c.id} {c.title}</Link> <span className="text-xs text-gray-500">({c.status})</span></span>) : <span className="text-gray-500">none</span>}</li>
          <li><span className="text-gray-400">Disputes:</span> {links.disputes.length ? links.disputes.map((d) => <span key={d.id}>#{d.id} {d.status} ({formatCurrency(d.amount)}) </span>) : <span className="text-gray-500">none</span>}</li>
          <li><span className="text-gray-400">Account:</span> <Link className="text-cyan-300 hover:underline" to={`/customer-profiles?user=${links.account.user_id}`}>{links.account.username}</Link>
            {links.account.profile && <span className="text-xs text-gray-500"> · profile {links.account.profile.band}</span>}</li>
        </ul>
      </Panel>
      <Panel id="shared" title="Shared identifiers" provenance={{ kind: 'recorded_fact', label: 'Recorded fact', note: 'Shared devices and IP addresses have innocent explanations. They are leads, not proof.' }}>
        <ul className="space-y-2"><SharedIdentifier label="Device" info={links.device} /><SharedIdentifier label="IP address" info={links.ip} /></ul>
        {links.ip?.private_address && <p className="text-xs text-gray-500 mt-2">This IP is a private address, so it says nothing about location.</p>}
      </Panel>
      <Panel id="cluster" title="Relationship cluster" provenance={{ kind: 'heuristic', label: 'Analyst aid' }}>
        {!links.cluster ? <p className="text-sm text-gray-400">This account is not in a detected cluster.</p>
          : links.cluster.unavailable ? <p className="text-sm text-gray-400">Cluster analysis is unavailable right now.</p>
          : <div className="text-sm text-gray-200 space-y-1">
              <p>{links.cluster.size} accounts · review priority {links.cluster.risk_band} ({links.cluster.risk_score}){links.cluster.corroborated ? '' : ' · not corroborated'}</p>
              <ul className="text-xs text-gray-400 list-disc ml-4">{links.cluster.reasons.map((r, i) => <li key={i}>{typeof r === 'string' ? r : r.text || JSON.stringify(r)}</li>)}</ul>
            </div>}
        <Link className="inline-block mt-3 text-sm text-cyan-300 hover:underline" to={`/relationships?transactionId=${t.id}`}>Open relationship graph</Link>
      </Panel>
      <p className="text-xs text-gray-500">Open in the <Link className="text-cyan-300 hover:underline" to={`/transactions/${t.id}`}>standard transaction page</Link>.</p>
    </aside>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400" aria-label="Provenance legend">
      <span>Every panel is labelled:</span>
      {Object.keys(PROVENANCE).map((k) => <ProvenanceBadge key={k} kind={k} />)}
    </div>
  );
}

export default function TransactionIntelligencePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState([]);

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.get(`/workspace/transactions/${id}/intelligence`)
      .then((r) => setView(r.data))
      .catch((e) => setError(e.response?.status === 404 ? 'Transaction not found.' : (e.response?.data?.error || 'Could not load the transaction analysis.')))
      .finally(() => setLoading(false));
  }, [id]);
  useEffect(() => { load(); setSelected([]); }, [load]);

  const toggle = (tid) => setSelected((s) => (s.includes(tid) ? s.filter((x) => x !== tid) : s.length >= MAX_COMPARE - 1 ? s : [...s, tid]));

  if (loading) return <div className="max-w-7xl mx-auto p-4 sm:p-6"><LoadingState label="Loading transaction analysis..." rows={5} /></div>;
  if (error) return <div className="max-w-7xl mx-auto p-4 sm:p-6"><ErrorState message={error} onRetry={load} /></div>;
  const t = view.transaction;
  const ids = [t.id, ...selected];

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
      <Link to="/transactions" className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-white"><ArrowLeft size={14} aria-hidden="true" /> Transactions</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeading icon={Microscope} title={`Transaction #${t.id} analysis`} subtitle={`${formatCurrency(t.amount)} at ${t.merchant} · ${t.username} · ${formatDateTime(t.created_at)}${t.is_synthetic ? ' · demo data' : ''}`} />
        <div className="flex flex-wrap gap-2">
          <CreateCaseButton transactionIds={[t.id]} alertIds={view.links.alert ? [view.links.alert.id] : []} defaultTitle={`Review transaction #${t.id}`} label="Create case" />
          <button type="button" disabled={selected.length === 0} onClick={() => navigate(`/transactions/compare?ids=${ids.join(',')}`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/20 text-sm text-white disabled:opacity-40 hover:bg-white/5">
            <GitCompare size={15} aria-hidden="true" /> Compare {selected.length ? `(${ids.length})` : ''}
          </button>
        </div>
      </div>
      <Legend />
      <Caveat>Explanations describe how the system reached its score. A high score or a model attribution is a reason to review, not proof of fraud.</Caveat>

      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <div className="lg:col-span-2 space-y-5 min-w-0">
          <DecisionPanel decision={view.decision} />
          <div className="grid md:grid-cols-2 gap-5">
            <MlPanel ml={view.explanation.ml} />
            <RulesPanel rules={view.explanation.rules} />
          </div>
          <FallbackPanel fallback={view.explanation.fallback} />
          <FeaturesPanel features={view.features} />
          <BehaviourPanel behaviour={view.behaviour} amount={t.amount} />
          <TimelinePanel timeline={view.timeline} selected={selected} onToggleCompare={toggle} canAdd />
        </div>
        <div className="lg:sticky lg:top-4 min-w-0"><ContextSidebar view={view} /></div>
      </div>
    </div>
  );
}
