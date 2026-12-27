import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../context/AuthContext';
import { formatCurrency, formatDateTime } from '../../utils/format';
import { LoadingState } from '../ui/States';

const EVIDENCE_LABEL = { ip: 'same IP address', device: 'same device identifier', merchants: 'several of the same uncommon merchants' };
const Row = ({ k, children }) => (children === null || children === undefined || children === '' ? null : <div className="flex justify-between gap-3 py-0.5"><dt className="text-gray-400">{k}</dt><dd className="text-gray-100 text-right min-w-0 break-words">{children}</dd></div>);

/** Details and evidence for the selected node. Everything comes from GET /relationships/node. */
export default function NodeDetails({ node, onExpand, onFocus, onToggleSelect, selectedForCase, expanded }) {
  const [d, setD] = useState(null); const [err, setErr] = useState(''); const [loading, setLoading] = useState(false);
  const id = node?.id;
  useEffect(() => {
    if (!id) { setD(null); return undefined; }
    let live = true; setLoading(true); setErr(''); setD(null);
    api.get('/relationships/node', { params: { id } }).then((r) => live && setD(r.data)).catch((e) => live && setErr(e.response?.data?.error || 'Could not load details')).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [id]);

  if (!node) return <p className="text-sm text-gray-400">Select a node to see its details and the evidence behind its links. Double-click a node, or press E when it is focused, to expand its connections.</p>;
  const canExpand = !node.common && !node.private;
  const inCase = selectedForCase?.includes(node.id);
  return (
    <section aria-label="Node details" className="space-y-3 text-sm">
      <div>
        <p className="text-xs uppercase tracking-wide text-gray-500">{node.type}</p>
        <h3 className="text-white font-semibold break-words">{node.label}</h3>
        {(node.confirmed_fraud || node.verdict === 'confirmed_fraud') && <p className="text-red-300 text-xs">Analyst-confirmed fraud ({node.type === 'case' ? 'case outcome' : 'alert verdict'})</p>}
      </div>
      {loading && <LoadingState label="Loading details..." rows={2} />}
      {err && <p role="alert" className="text-red-400 text-xs">{err}</p>}
      {d && (
        <>
          <dl>
            {d.type === 'account' && <>
              <Row k="Member since">{d.member_since && formatDateTime(d.member_since)}</Row>
              <Row k={`Transactions (${d.activity.window_days}d)`}>{d.activity.transactions}</Row><Row k="Volume">{formatCurrency(d.activity.volume)}</Row>
              <Row k="Last activity">{d.activity.last_at && formatDateTime(d.activity.last_at)}</Row><Row k="Open alerts">{d.open_alerts}</Row>
              <Row k="Analyst verdicts">{Object.keys(d.analyst_verdicts).length ? Object.entries(d.analyst_verdicts).map(([k, v]) => `${k.replace('_', ' ')}: ${v}`).join(', ') : 'none'}</Row>
              <Row k="Cluster">{d.cluster ? `${d.cluster.size} accounts (${d.cluster.id})` : 'none'}</Row></>}
            {d.type === 'transaction' && <>
              <Row k="Amount">{formatCurrency(d.amount)}</Row><Row k="Merchant">{d.merchant}</Row><Row k="Account">{d.username}</Row><Row k="When">{formatDateTime(d.at)}</Row>
              <Row k="Risk">{d.risk_level} ({d.fraud_score})</Row><Row k="Alert">{d.alert ? `#${d.alert.id} ${d.alert.status}${d.alert.verdict ? ` · ${d.alert.verdict.replace('_', ' ')}` : ''}` : 'none'}</Row>
              <Row k="Cases">{d.cases.length ? d.cases.map((c) => <Link key={c.id} className="text-cyan-300 hover:underline mr-1" to={`/cases/${c.id}`}>#{c.id}</Link>) : 'none'}</Row></>}
            {(d.type === 'ip' || d.type === 'device') && <><Row k="Accounts using it">{d.accounts}</Row><Row k="Treated as">{d.common ? 'shared infrastructure' : 'a lead'}</Row></>}
            {d.type === 'merchant' && <><Row k="Accounts buying here">{d.accounts}</Row><Row k="Treated as">{d.common ? 'popular merchant' : 'uncommon merchant'}</Row></>}
            {d.type === 'case' && <><Row k="Title">{d.title}</Row><Row k="Status">{d.status}</Row><Row k="Priority">{d.priority}</Row><Row k="Assignee">{d.assignee || 'unassigned'}</Row><Row k="Outcome">{d.outcome ? d.outcome.replace('_', ' ') : 'not decided'}</Row><Row k="Transactions / accounts">{`${d.transactions} / ${d.accounts}`}</Row></>}
          </dl>
          {d.links?.length > 0 && (
            <div>
              <h4 className="text-gray-300 text-xs font-semibold mb-1">Evidence for links to other accounts</h4>
              <ul className="space-y-1.5">{d.links.map((l) => (
                <li key={l.with} className="text-xs text-gray-300 border-l-2 pl-2" style={{ borderColor: l.strong ? '#f97316' : '#eab308' }}>
                  <button type="button" className="text-cyan-300 hover:underline" onClick={() => onFocus(l.with)}>{l.username}</button> · {l.strong ? 'suspected link' : 'weak lead'} (strength {l.strength})
                  <div className="text-gray-400">{[...new Set(l.evidence.map((e) => EVIDENCE_LABEL[e.type] || e.type))].join(', ')}</div>
                </li>))}</ul>
            </div>)}
          {d.account_list?.length > 0 && <ul className="text-xs space-y-0.5">{d.account_list.map((a) => <li key={a.id}><button type="button" className="text-cyan-300 hover:underline" onClick={() => onFocus(a.id)}>{a.username}</button> <span className="text-gray-500">· {a.transactions} txn</span></li>)}</ul>}
          {d.caveats?.map((c) => <p key={c} className="text-xs text-gray-500">{c}</p>)}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {d.actions?.profile && <Link className="text-cyan-300 hover:underline" to={d.actions.profile}>Customer profile</Link>}
            {d.actions?.analysis && <Link className="text-cyan-300 hover:underline" to={d.actions.analysis}>Transaction analysis</Link>}
            {d.actions?.case && <Link className="text-cyan-300 hover:underline" to={d.actions.case}>Open case</Link>}
          </div>
        </>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!canExpand || expanded} onClick={() => onExpand(node.id)} className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 disabled:opacity-40 text-white text-xs">{expanded ? 'Expanded' : canExpand ? 'Expand connections' : 'Not expandable (shared)'}</button>
        {(node.type === 'transaction' || node.type === 'account') && (
          <button type="button" aria-pressed={Boolean(inCase)} onClick={() => onToggleSelect(node.id)} className={`px-3 py-1.5 rounded-lg border text-xs ${inCase ? 'border-cyan-400 text-cyan-300' : 'border-white/20 text-gray-200 hover:bg-white/5'}`}>{inCase ? 'Selected for a case' : 'Select for a case'}</button>)}
      </div>
    </section>
  );
}
