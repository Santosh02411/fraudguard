import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../context/AuthContext';
import CreateCaseButton from '../cases/CreateCaseButton';
import { apiCode, apiMessage } from '../cases/caseUi';

/**
 * Create a case from, or add to an existing case, the transactions/alerts selected on the graph.
 * Selecting an account selects its suspicious transactions that are on the graph. Items already in another case are
 * rejected by the API and reported here.
 */
export function selectionItems(graph, selected) {
  const txns = new Map();
  for (const id of selected) {
    const n = graph.nodes.find((x) => x.id === id);
    if (!n) continue;
    if (n.type === 'transaction' && n.transaction_id) txns.set(n.transaction_id, n);
    if (n.type === 'account') graph.nodes.filter((t) => t.type === 'transaction' && t.user_id === n.user_id && t.transaction_id).forEach((t) => txns.set(t.transaction_id, t));
  }
  const list = [...txns.values()];
  // an alerted transaction is added through its alert, so the case shows the alert workflow; the rest go in as transactions
  return { alertIds: list.filter((t) => t.alert_id && !t.resolved).map((t) => t.alert_id), transactionIds: list.filter((t) => !(t.alert_id && !t.resolved)).map((t) => t.transaction_id), count: list.length };
}

export default function GraphCasePanel({ graph, selected, onClear, defaultTitle }) {
  const items = useMemo(() => selectionItems(graph, selected), [graph, selected]);
  const [cases, setCases] = useState([]); const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null);
  useEffect(() => { api.get('/investigations', { params: { limit: 50 } }).then((r) => setCases((r.data.cases || []).filter((c) => c.status !== 'closed'))).catch(() => setCases([])); }, []);

  const add = async () => {
    setBusy(true); setMsg(null);
    const c = cases.find((x) => String(x.id) === target);
    try {
      const { data } = await api.post(`/investigations/${target}/items`, { alertIds: items.alertIds, transactionIds: items.transactionIds, ...(c?.version ? { version: c.version } : {}) });
      setMsg({ ok: true, text: `Added ${data.added} item(s) to case #${target}.`, caseId: target });
    } catch (e) {
      setMsg({ ok: false, text: apiMessage(e, 'Could not add to the case'), caseId: apiCode(e) === 'ITEM_IN_OTHER_CASE' ? e.response?.data?.details?.caseId : null });
    } finally { setBusy(false); }
  };

  if (!selected.length) return <p className="text-xs text-gray-500">To open a case from this graph, select accounts or transactions with “Select for a case”. A case holds transactions and alerts; selecting an account takes its suspicious transactions shown here.</p>;
  const nothing = items.count === 0;
  return (
    <section aria-label="Case from selection" className="space-y-2 text-sm">
      <p className="text-gray-200">{selected.length} selected · {items.count} transaction(s), {items.alertIds.length} with an open alert <button type="button" className="text-gray-400 underline ml-2" onClick={onClear}>Clear</button></p>
      {nothing ? <p className="text-xs text-yellow-300">Nothing a case can hold: the selected accounts have no suspicious transactions in this view. Select a transaction instead.</p> : (
        <>
          <CreateCaseButton alertIds={items.alertIds} transactionIds={items.transactionIds} defaultTitle={defaultTitle} label="Create new case" />
          {cases.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="graph-existing-case" className="text-xs text-gray-400">or add to</label>
              <select id="graph-existing-case" value={target} onChange={(e) => setTarget(e.target.value)} className="bg-[#0a0f14] border border-white/20 rounded-lg px-2 py-1 text-xs text-white max-w-[14rem]">
                <option value="">Choose an open case…</option>{cases.map((c) => <option key={c.id} value={c.id}>#{c.id} {c.title}</option>)}</select>
              <button type="button" disabled={!target || busy} onClick={add} className="px-3 py-1 rounded-lg border border-white/20 text-xs text-white disabled:opacity-40 hover:bg-white/5">Add selection</button>
            </div>)}
        </>)}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-green-300' : 'text-red-400'}`}>{msg.text} {msg.caseId && <Link className="underline" to={`/cases/${msg.caseId}`}>Open case #{msg.caseId}</Link>}</p>}
    </section>
  );
}
