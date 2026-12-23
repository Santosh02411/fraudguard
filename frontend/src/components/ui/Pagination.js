import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatNumber } from '../../utils/format';

/**
 * Shared pager for every server-paginated table. Takes the backend's `pagination` object
 * ({ page, limit, total, totalPages }) so pages stop re-deriving "showing X–Y of Z" by hand.
 */
export default function Pagination({ pagination, onPageChange, label = 'results', busy = false, alwaysShow = false }) {
  if (!pagination) return null;
  const { page = 1, limit = 20, total = 0 } = pagination;
  const totalPages = pagination.total_pages || pagination.totalPages || Math.max(1, Math.ceil(total / limit));
  if (total === 0 || (!alwaysShow && totalPages <= 1)) return null;
  const from = (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);
  const btn = 'inline-flex items-center gap-1 rounded-lg bg-white/5 px-3 py-1.5 text-sm text-gray-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <nav aria-label={`${label} pagination`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm text-gray-400 sm:px-6">
      <p aria-live="polite">Showing {formatNumber(from)}–{formatNumber(to)} of {formatNumber(total)} {label}</p>
      <div className="flex items-center gap-2">
        <button type="button" className={btn} disabled={busy || page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page"><ChevronLeft size={14} aria-hidden="true" /> Previous</button>
        <span aria-current="page">Page {page} of {totalPages}</span>
        <button type="button" className={btn} disabled={busy || page >= totalPages} onClick={() => onPageChange(page + 1)} aria-label="Next page">Next <ChevronRight size={14} aria-hidden="true" /></button>
      </div>
    </nav>
  );
}
