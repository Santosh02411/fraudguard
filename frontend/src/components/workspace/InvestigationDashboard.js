import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { Network, FolderOpen, AlertTriangle, MessageSquare, CheckCircle2, ArrowRight } from 'lucide-react';
import { api, useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { LoadingState, ErrorState, EmptyState } from '../ui/States';
import ChartFrame from '../ui/ChartFrame';
import { formatCurrency, formatDateTime } from '../../utils/format';
import { PriorityBadge, ageLabel } from './ui';
import { CASE_STATUS_LABEL } from '../cases/caseUi';

const REFRESH_MS = 60000;
const BAND_STYLE = { high: 'text-red-300 border-red-500/40', medium: 'text-yellow-300 border-yellow-500/40', low: 'text-green-300 border-green-500/40' };

/** One strip of the numbers that decide what to do next. Each is a link to the queue filtered to exactly those items. */
function Triage({ p }) {
  const items = [
    { label: 'Unresolved high-risk alerts', value: p.unresolved_high_risk, to: '/queue?type=alert&priority=high', tone: p.unresolved_high_risk ? 'text-red-300' : 'text-gray-300' },
    { label: 'Past their SLA', value: p.overdue, to: '/queue', tone: p.overdue ? 'text-orange-300' : 'text-gray-300' },
    { label: 'Unassigned', value: p.unassigned, to: '/queue?assignee=unassigned', tone: p.unassigned ? 'text-yellow-300' : 'text-gray-300' },
    { label: 'Escalated', value: p.escalated, to: '/queue', tone: 'text-gray-200' },
    { label: 'Assigned to me', value: p.mine, to: '/queue?mine=true', tone: 'text-cyan-300' },
  ];
  return (
    <section aria-label="What needs attention" className="bg-[#111820] border border-white/10 rounded-xl">
      <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-x divide-y lg:divide-y-0 divide-white/10">
        {items.map((i) => (
          <li key={i.label}>
            <Link to={i.to} className="block px-4 py-3.5 hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-xl">
              <span className={`block text-2xl font-bold tabular-nums ${i.tone}`}>{i.value}</span>
              <span className="block text-xs text-gray-400 mt-0.5">{i.label}</span>
            </Link>
          </li>
        ))}
      </ul>
      {p.stale_cases > 0 && <p className="px-4 py-2 border-t border-white/10 text-xs text-yellow-300">{p.stale_cases} open case{p.stale_cases === 1 ? ' has' : 's have'} had no activity for 48 hours or more.</p>}
    </section>
  );
}

function Card({ title, icon: Icon, to, linkLabel, children, id }) {
  return (
    <section aria-labelledby={id} className="bg-[#111820] border border-white/10 rounded-xl min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 pt-4">
        <h2 id={id} className="text-white font-semibold flex items-center gap-2"><Icon size={15} className="text-cyan-400" aria-hidden="true" />{title}</h2>
        {to && <Link to={to} className="text-xs text-cyan-300 hover:underline inline-flex items-center gap-1">{linkLabel} <ArrowRight size={12} aria-hidden="true" /></Link>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

function UrgentCases({ cases }) {
  if (!cases.length) return <EmptyState icon={CheckCircle2} title="No open cases" subtitle="Group related alerts into a case to start an investigation." />;
  return (
    <ul className="divide-y divide-white/5">
      {cases.map((c) => (
        <li key={c.id} className="py-2.5 first:pt-0 last:pb-0">
          <div className="flex items-start gap-3">
            <PriorityBadge priority={c.priority} />
            <div className="min-w-0 flex-1">
              <Link to={`/cases/${c.id}`} className="text-white hover:text-cyan-300 font-medium block truncate">#{c.id} {c.title}</Link>
              <p className="text-xs text-gray-500">
                {CASE_STATUS_LABEL[c.status] || c.status} · {c.assignee ? `assigned to ${c.assignee}` : <span className="text-yellow-300/90">unassigned</span>} · open {ageLabel(c.age_hours)}
                {c.overdue && <span className="text-red-300"> · {c.overdue_alerts} alert{c.overdue_alerts === 1 ? '' : 's'} overdue</span>}
                {c.escalation_level > 0 && <span className="text-orange-300"> · escalation level {c.escalation_level}</span>}
                {c.stale && <span className="text-yellow-300"> · idle {ageLabel(c.idle_hours)}</span>}
              </p>
            </div>
            <span className="text-xs text-gray-400 tabular-nums shrink-0">{c.open_alerts} alert{c.open_alerts === 1 ? '' : 's'}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function HighRiskAlerts({ alerts }) {
  if (!alerts.length) return <EmptyState icon={CheckCircle2} title="No unresolved high-risk alerts" subtitle="Alerts already in a case are shown under that case." />;
  return (
    <ul className="divide-y divide-white/5">
      {alerts.map((a) => (
        <li key={a.id} className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap sm:flex-nowrap items-start gap-x-3 gap-y-1">
          <PriorityBadge priority={a.priority} />
          <div className="min-w-0 flex-1">
            <Link to={`/transactions/${a.links.transaction_id}/intelligence`} className="text-white hover:text-cyan-300 font-medium">{formatCurrency(a.amount)} at {a.merchant}</Link>
            <p className="text-xs text-gray-500">
              {a.account} · {a.location} · score {a.score} · {ageLabel(a.age_hours)} old
              {a.overdue && <span className="text-red-300"> · overdue</span>}
              {!a.assignee && <span className="text-yellow-300/90"> · unassigned</span>}
            </p>
          </div>
          <span className="flex gap-3 text-xs sm:shrink-0 basis-full sm:basis-auto pl-1 sm:pl-0">
            <Link to={`/relationships?transactionId=${a.links.transaction_id}`} className="text-cyan-300 hover:underline">Network</Link>
            <Link to={`/customer-profiles?user=${a.links.user_id}`} className="text-cyan-300 hover:underline">Account</Link>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Clusters({ clusters }) {
  if (!clusters.available) return <p role="status" className="text-sm text-gray-400">{clusters.error}</p>;
  if (!clusters.items.length) return <EmptyState icon={Network} title={`No clusters in the last ${clusters.window_days} days`} subtitle="Accounts are only grouped when independent kinds of evidence agree." />;
  return (
    <ul className="space-y-3">
      {clusters.items.map((c) => (
        <li key={c.cluster_id} className="rounded-lg border border-white/10 p-3">
          <div className="flex items-center justify-between gap-2">
            <Link to={`/relationships`} className="text-white font-medium hover:text-cyan-300">{c.size} linked accounts</Link>
            <span className={`text-[11px] uppercase font-semibold border rounded-full px-2 py-0.5 ${BAND_STYLE[c.risk_band] || BAND_STYLE.low}`}>{c.risk_band} · {c.risk_score}</span>
          </div>
          <p className="text-xs text-gray-400 mt-1">{c.members.map((m) => m.username).join(', ')}{c.size > c.members.length ? ` +${c.size - c.members.length}` : ''}</p>
          <ul className="mt-1.5 text-xs text-gray-400 list-disc pl-4">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          <p className="text-xs text-gray-500 mt-1.5">{formatCurrency(c.exposure_amount)} exposure · {c.open_alerts} open alert{c.open_alerts === 1 ? '' : 's'}{!c.corroborated && ' · not corroborated by independent evidence'}</p>
        </li>
      ))}
      <li className="text-[11px] text-gray-500">A review priority, not a finding of fraud.</li>
    </ul>
  );
}

const ACTIVITY_ICON = { alert_comment: MessageSquare, alert_resolved: CheckCircle2 };
function Activity({ items }) {
  if (!items.length) return <EmptyState icon={MessageSquare} title="No investigator activity yet" subtitle="Notes, assignments and resolutions will appear here." />;
  return (
    <ol className="space-y-2.5">
      {items.map((a, i) => {
        const Icon = ACTIVITY_ICON[a.kind] || FolderOpen;
        const to = a.ref?.type === 'case' ? `/cases/${a.ref.id}` : a.ref?.type === 'alert' ? '/alerts' : null;
        return (
          <li key={`${a.at}-${i}`} className="flex gap-2.5 text-sm">
            <Icon size={14} className="mt-1 text-gray-500 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-gray-200 break-words">{to ? <Link to={to} className="hover:text-cyan-300">{a.summary}</Link> : a.summary}</p>
              <p className="text-xs text-gray-500">{a.actor || 'system'}{a.ref?.label ? ` · ${a.ref.label}` : ''} · <time dateTime={a.at}>{formatDateTime(a.at)}</time></p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Flow({ days }) {
  const total = days.reduce((s, d) => ({ o: s.o + d.opened, r: s.r + d.resolved }), { o: 0, r: 0 });
  const data = days.map((d) => ({ ...d, label: d.day.slice(5) }));
  return (
    <>
      <p className="text-xs text-gray-400 mb-2">{total.o} opened and {total.r} resolved in the last 7 days{total.o > total.r ? ': the backlog is growing.' : total.r > total.o ? ': the backlog is shrinking.' : '.'}</p>
      <ChartFrame label="Alerts opened and resolved per day" summary={`Opened ${total.o}, resolved ${total.r} over 7 days. ${days.map((d) => `${d.day}: ${d.opened} opened, ${d.resolved} resolved`).join('; ')}.`}>
        <ResponsiveContainer width="100%" height={150}>
          <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -20 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#ffffff10" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: '#9ca3af', fontSize: 11 }} />
            <YAxis allowDecimals={false} tick={{ fill: '#9ca3af', fontSize: 11 }} />
            <Tooltip contentStyle={{ background: '#0a0f14', border: '1px solid #ffffff20', borderRadius: 8, fontSize: 12 }} cursor={{ fill: '#ffffff08' }} />
            <Bar dataKey="opened" name="Opened" fill="#a78bfa" radius={[3, 3, 0, 0]} />
            <Bar dataKey="resolved" name="Resolved" fill="#22d3ee" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartFrame>
      <p className="text-[11px] text-gray-500 mt-1"><span className="text-purple-300">■</span> opened · <span className="text-cyan-300">■</span> resolved</p>
    </>
  );
}

export default function InvestigationDashboard() {
  const { user } = useAuth();
  const { socket, connected, resyncToken } = useSocket();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const last = useRef(0);

  const load = useCallback((quiet = false) => {
    if (!quiet) { setLoading(true); setError(''); }
    return api.get('/workspace/overview')
      .then((r) => { setData(r.data); setError(''); last.current = Date.now(); })
      .catch((e) => { if (!quiet) setError(e.response?.data?.error || 'Failed to load the investigation overview'); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load, resyncToken]);
  useEffect(() => { const t = setInterval(() => load(true), REFRESH_MS); return () => clearInterval(t); }, [load]);
  // A newly flagged transaction changes the queue; refresh (at most every 10s) instead of patching counters locally.
  useEffect(() => {
    if (!socket) return undefined;
    const onTxn = ({ transaction: t }) => { if (t?.risk_level && t.risk_level !== 'low' && Date.now() - last.current > 10000) load(true); };
    socket.on('transaction:new', onTxn);
    return () => socket.off('transaction:new', onTxn);
  }, [socket, load]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">Investigation workspace</h1>
          <p className="text-gray-400 mt-1">{greeting}, {user?.username}. {data ? (data.pressure.queue_total ? `${data.pressure.queue_total} item${data.pressure.queue_total === 1 ? '' : 's'} in the queue.` : 'The queue is clear.') : ''}</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link to="/queue" className="inline-flex items-center gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white px-3.5 py-1.5 rounded-lg">Open the queue <ArrowRight size={14} aria-hidden="true" /></Link>
          <span className={`flex items-center gap-2 px-3 py-1.5 rounded-full border ${connected ? 'text-green-400 border-green-500/20 bg-green-500/5' : 'text-gray-500 border-white/10 bg-white/5'}`}>
            <span className={`relative flex w-2 h-2 rounded-full ${connected ? 'bg-green-400' : 'bg-gray-600'}`} aria-hidden="true" />{connected ? 'Live' : 'Offline'}
          </span>
        </div>
      </div>

      {loading && !data && <LoadingState label="Loading the investigation overview..." />}
      {error && !data && <ErrorState message={error} onRetry={() => load()} />}
      {data && (
        <>
          <Triage p={data.pressure} />
          <div className="grid lg:grid-cols-5 gap-5">
            <div className="lg:col-span-3 space-y-5 min-w-0">
              <Card id="urgent-cases" title="Urgent cases" icon={FolderOpen} to="/cases" linkLabel="All cases"><UrgentCases cases={data.urgent_cases} /></Card>
              <Card id="hr-alerts" title="Unresolved high-risk alerts" icon={AlertTriangle} to="/queue?type=alert&priority=high" linkLabel="In the queue"><HighRiskAlerts alerts={data.high_risk_alerts} /></Card>
            </div>
            <div className="lg:col-span-2 space-y-5 min-w-0">
              <Card id="clusters" title="Suspicious clusters" icon={Network} to="/relationships" linkLabel="Relationships"><Clusters clusters={data.clusters} /></Card>
              <Card id="activity" title="Recent investigator activity" icon={MessageSquare}><Activity items={data.activity} /></Card>
              <Card id="flow" title="Alert flow" icon={AlertTriangle}><Flow days={data.flow_7d} /></Card>
            </div>
          </div>
          {data.truncated && <p className="text-xs text-amber-300">The queue is very large; counts cover the most recent 1,000 alerts and cases.</p>}
        </>
      )}
    </div>
  );
}
