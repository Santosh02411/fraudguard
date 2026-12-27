import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ListChecks } from 'lucide-react';
import { api } from '../context/AuthContext';
import PageHeading from '../components/ui/PageHeading';
import { LoadingState, ErrorState, EmptyState } from '../components/ui/States';
import Pagination from '../components/ui/Pagination';
import QueueTable from '../components/workspace/QueueTable';

const field = 'bg-[#0a0f14] border border-white/20 rounded-lg px-2 py-1 text-white';

/** Everything that needs an investigator, in the order it should be worked: priority, then overdue, then age. */
export default function QueuePage() {
  const [params, setParams] = useSearchParams();
  const f = { priority: params.get('priority') || '', type: params.get('type') || '', assignee: params.get('assignee') || '', mine: params.get('mine') === 'true' };
  const page = Number(params.get('page') || 1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const set = (patch) => {
    const next = new URLSearchParams(params);
    Object.entries({ page: 1, ...patch }).forEach(([k, v]) => { if (v === '' || v === false || (v === 1 && k === 'page')) next.delete(k); else next.set(k, String(v)); });
    setParams(next);
  };

  const load = useCallback(() => {
    setLoading(true); setError('');
    const q = { page, limit: 20 };
    if (f.priority) q.priority = f.priority;
    if (f.type) q.type = f.type;
    if (f.assignee) q.assignee = f.assignee;
    if (f.mine) q.mine = 'true';
    api.get('/workspace/queue', { params: q }).then((r) => setData(r.data)).catch((e) => setError(e.response?.data?.error || 'Failed to load the queue')).finally(() => setLoading(false));
  }, [page, f.priority, f.type, f.assignee, f.mine]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const c = data?.counts;
  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto space-y-5 animate-page-in">
      <PageHeading icon={ListChecks} title="Investigation queue" subtitle="Open cases and the alerts not yet in a case, most urgent first." />
      <form className="bg-[#111820] border border-white/10 rounded-xl p-4 flex flex-wrap items-end gap-3 text-sm" onSubmit={(e) => e.preventDefault()} aria-label="Queue filters">
        <div><label htmlFor="q-type" className="block text-gray-400 text-xs">Type</label>
          <select id="q-type" className={field} value={f.type} onChange={(e) => set({ type: e.target.value })}><option value="">Cases and alerts</option><option value="case">Cases</option><option value="alert">Alerts</option></select></div>
        <div><label htmlFor="q-prio" className="block text-gray-400 text-xs">Priority</label>
          <select id="q-prio" className={field} value={f.priority} onChange={(e) => set({ priority: e.target.value })}><option value="">All</option>{['critical', 'high', 'medium', 'low'].map((p) => <option key={p} value={p}>{p}</option>)}</select></div>
        <div><label htmlFor="q-asg" className="block text-gray-400 text-xs">Assignment</label>
          <select id="q-asg" className={field} value={f.assignee} onChange={(e) => set({ assignee: e.target.value })}><option value="">Anyone</option><option value="unassigned">Unassigned</option></select></div>
        <label className="flex items-center gap-2 text-gray-300 pb-1"><input type="checkbox" checked={f.mine} onChange={(e) => set({ mine: e.target.checked })} /> Assigned to me</label>
        {c && <p className="ml-auto text-xs text-gray-400" role="status">{c.total} in queue · {c.overdue} overdue · {c.unassigned} unassigned · {c.escalated} escalated</p>}
      </form>
      <div className="bg-[#111820] border border-white/10 rounded-xl p-4">
        {loading && <LoadingState label="Loading the queue..." />}
        {error && <ErrorState message={error} onRetry={load} />}
        {!loading && !error && data && (data.items.length === 0
          ? <EmptyState icon={ListChecks} title="Nothing in the queue" subtitle="No open cases or unresolved alerts match these filters." />
          : <QueueTable items={data.items} />)}
        {data?.truncated && <p className="text-xs text-amber-300 mt-3">The queue is very large; only the most recent 1,000 alerts and cases were scanned.</p>}
        {data && data.total > data.limit && <Pagination pagination={{ page: data.page, limit: data.limit, total: data.total, totalPages: Math.ceil(data.total / data.limit) }} onPageChange={(p) => set({ page: p })} busy={loading} label="queue items" />}
      </div>
    </div>
  );
}
