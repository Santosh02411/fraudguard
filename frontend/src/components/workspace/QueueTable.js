import React from 'react';
import { Link } from 'react-router-dom';
import { FolderOpen, AlertTriangle, TrendingUp } from 'lucide-react';
import { formatCurrency } from '../../utils/format';
import { CASE_STATUS_LABEL } from '../cases/caseUi';
import { PriorityBadge, ageLabel } from './ui';

function Escalation({ item }) {
  const bits = [];
  if (item.overdue) bits.push(<span key="o" className="text-red-300 font-medium">{item.type === 'case' ? `${item.overdue_alerts} overdue` : 'Overdue'}</span>);
  if (item.escalation_level > 0) bits.push(<span key="e" className="inline-flex items-center gap-0.5 text-orange-300"><TrendingUp size={12} aria-hidden="true" /> Level {item.escalation_level}</span>);
  if (item.type === 'case' && item.stale) bits.push(<span key="s" className="text-yellow-300">Idle {ageLabel(item.idle_hours)}</span>);
  if (item.type === 'alert' && !item.overdue && item.due_at) bits.push(<span key="d" className="text-gray-400">Due {new Date(item.due_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>);
  return bits.length ? <span className="flex flex-col gap-0.5 text-xs">{bits}</span> : <span className="text-gray-600">—</span>;
}

/** The unified investigation queue: cases and the alerts that are not yet part of a case. */
export default function QueueTable({ items, compact = false, caption = 'Investigation queue' }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="text-left text-gray-400 text-xs border-b border-white/10">
            <th scope="col" className="py-2 pr-3 font-medium">Priority</th>
            <th scope="col" className="py-2 pr-3 font-medium">Item</th>
            {!compact && <th scope="col" className="py-2 pr-3 font-medium">Status</th>}
            <th scope="col" className="py-2 pr-3 font-medium">Assignee</th>
            <th scope="col" className="py-2 pr-3 font-medium">Age</th>
            <th scope="col" className="py-2 pr-3 font-medium">Escalation</th>
            <th scope="col" className="py-2 font-medium">Go to</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={`${i.type}-${i.id}`} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03] align-top">
              <td className="py-2.5 pr-3"><PriorityBadge priority={i.priority} /></td>
              <td className="py-2.5 pr-3 min-w-[12rem]">
                <div className="flex items-start gap-2">
                  {i.type === 'case' ? <FolderOpen size={14} className="mt-1 text-cyan-400 shrink-0" aria-label="Case" /> : <AlertTriangle size={14} className="mt-1 text-purple-400 shrink-0" aria-label="Alert" />}
                  <div className="min-w-0">
                    {i.type === 'case'
                      ? <Link to={`/cases/${i.id}`} className="text-white hover:text-cyan-300 font-medium">#{i.id} {i.title}</Link>
                      : <Link to={`/transactions/${i.links.transaction_id}/intelligence`} className="text-white hover:text-cyan-300 font-medium">{i.title}</Link>}
                    <p className="text-xs text-gray-500">
                      {i.type === 'case'
                        ? `${i.open_alerts} open alert${i.open_alerts === 1 ? '' : 's'} · ${i.transactions} transaction${i.transactions === 1 ? '' : 's'}`
                        : `Alert #${i.id} · ${i.account} · ${i.location} · score ${i.score}`}
                    </p>
                  </div>
                </div>
              </td>
              {!compact && <td className="py-2.5 pr-3 text-gray-300">{i.type === 'case' ? CASE_STATUS_LABEL[i.status] || i.status : i.status}</td>}
              <td className="py-2.5 pr-3">{i.assignee ? <span className="text-gray-200">{i.assignee}</span> : <span className="text-yellow-300/80">Unassigned</span>}</td>
              <td className="py-2.5 pr-3 tabular-nums text-gray-300">{ageLabel(i.age_hours)}</td>
              <td className="py-2.5 pr-3"><Escalation item={i} /></td>
              <td className="py-2.5">
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {i.type === 'case' && <Link to={`/cases/${i.id}`} className="text-cyan-300 hover:underline">Case</Link>}
                  {i.links.transaction_id && <Link to={`/transactions/${i.links.transaction_id}/intelligence`} className="text-cyan-300 hover:underline">Transaction</Link>}
                  {i.links.user_id && <Link to={`/customer-profiles?user=${i.links.user_id}`} className="text-cyan-300 hover:underline">Account</Link>}
                  {i.links.transaction_id && <Link to={`/relationships?transactionId=${i.links.transaction_id}`} className="text-cyan-300 hover:underline">Network</Link>}
                </span>
                {i.type === 'alert' && i.amount !== undefined && <span className="sr-only">{formatCurrency(i.amount)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
