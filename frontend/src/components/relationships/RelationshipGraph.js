import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';
import { forceLayout, bounds, neighbourSet, WIDTH, HEIGHT } from './graphLayout';

export { forceLayout as layout } from './graphLayout';

const RISK_FILL = { high: '#ef4444', medium: '#f59e0b', low: '#0e7490' };
const EDGE_STYLE = {
  confirmed: { stroke: '#ef4444', width: 3, dash: undefined, label: 'confirmed fraud' },
  near_confirmed: { stroke: '#fb7185', width: 3, dash: undefined, label: 'suspected link to a confirmed-fraud account' },
  suspected: { stroke: '#f97316', width: 3, dash: undefined, label: 'suspected link' },
  lead: { stroke: '#eab308', width: 1.5, dash: '5 4', label: 'weak lead' },
  fact: { stroke: '#4b5563', width: 1, dash: undefined, label: 'recorded activity' },
};
const edgeTitle = (e) => (e.type === 'strong_link' || e.type === 'weak_lead'
  ? `${EDGE_STYLE[e.standing || (e.type === 'strong_link' ? 'suspected' : 'lead')].label} (strength ${e.strength}): ${(e.evidence || []).join(' + ')}`
  : { uses: `${e.transactions ?? ''} transaction(s) using this identifier`, made_by: 'made by this account', purchased_at: `${e.transactions ?? ''} purchase(s)`, contains: 'case contains this transaction', investigated_in: `${e.transactions ?? ''} item(s) in this case` }[e.type] || e.type);

export function nodeLabel(n) {
  const base = n.type === 'account' ? `Account ${n.label}` : `${n.type} ${n.label}`;
  const flags = [];
  if (n.type === 'account' || n.type === 'transaction') { if (n.confirmed_fraud || n.verdict === 'confirmed_fraud') flags.push('analyst-confirmed fraud'); if (n.risk_level) flags.push(`${n.risk_level} risk`); }
  if (n.unresolved_alerts) flags.push(`${n.unresolved_alerts} open alert(s)`);
  if (n.type === 'case') flags.push(n.status);
  if (n.cluster_id) flags.push(`cluster ${n.cluster_id}`);
  if (n.note) flags.push(n.note); else if (n.accounts) flags.push(`${n.accounts} account(s)`);
  return flags.length ? `${base}: ${flags.join(', ')}` : base;
}

const Node = React.memo(function Node({ n, p, selected, dim, marked, onSelect, onExpand, onHover, showLabel }) {
  const [x, y] = p;
  const confirmed = n.confirmed_fraud || n.verdict === 'confirmed_fraud';
  const label = n.label.length > 16 ? `${n.label.slice(0, 15)}…` : n.label;
  const ring = selected ? '#ffffff' : marked ? '#22d3ee' : n.seed ? '#e5e7eb' : 'transparent';
  return (
    <g data-testid={`node-${n.id}`} data-type={n.type} tabIndex={0} role="button" aria-pressed={selected} aria-label={nodeLabel(n)}
      opacity={dim ? 0.25 : 1} style={{ cursor: 'pointer', outline: 'none' }}
      onClick={(e) => { e.stopPropagation(); onSelect(n.id); }} onDoubleClick={(e) => { e.stopPropagation(); onExpand(n.id); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n.id); } else if (e.key === 'e' || e.key === 'E') onExpand(n.id); }}
      onFocus={() => onHover(n.id)} onBlur={() => onHover(null)} onMouseEnter={() => onHover(n.id)} onMouseLeave={() => onHover(null)}>
      <title>{nodeLabel(n)}</title>
      {(selected || marked) && <circle cx={x} cy={y} r={22} fill="none" stroke={ring} strokeWidth={2} strokeDasharray={marked && !selected ? '4 3' : undefined} />}
      {n.type === 'account' && <circle cx={x} cy={y} r={n.seed ? 16 : 12} fill={confirmed ? '#ef4444' : RISK_FILL[n.risk_level] && n.risk_level !== 'low' ? RISK_FILL[n.risk_level] : '#0e7490'} stroke={n.seed ? '#fff' : '#22d3ee'} strokeWidth={n.seed ? 3 : 1.5} />}
      {n.type === 'transaction' && <rect x={x - 9} y={y - 9} width="18" height="18" transform={`rotate(45 ${x} ${y})`} fill={confirmed ? '#ef4444' : RISK_FILL[n.risk_level] || '#a855f7'} stroke="#fff" strokeWidth="1.5" />}
      {(n.type === 'ip' || n.type === 'device') && <rect x={x - 11} y={y - 8} width="22" height="16" rx={n.type === 'ip' ? 3 : 8} fill={n.common ? 'none' : '#374151'} stroke={n.common ? '#f59e0b' : '#9ca3af'} strokeDasharray={n.common ? '3 2' : undefined} />}
      {n.type === 'merchant' && <path d={`M${x - 11},${y + 8} L${x - 11},${y - 3} L${x},${y - 10} L${x + 11},${y - 3} L${x + 11},${y + 8} Z`} fill={n.common ? 'none' : '#1f2937'} stroke={n.common ? '#f59e0b' : '#34d399'} strokeDasharray={n.common ? '3 2' : undefined} />}
      {n.type === 'case' && <path d={`M${x - 12},${y - 8} h8 l3,3 h13 v13 h-24 Z`} fill={confirmed ? '#7f1d1d' : n.status === 'closed' ? '#374151' : '#164e63'} stroke={confirmed ? '#ef4444' : '#22d3ee'} strokeWidth="1.5" />}
      {showLabel && <text x={x} y={y + (n.type === 'account' ? 28 : 23)} textAnchor="middle" fontSize="10" fill="#d1d5db" style={{ pointerEvents: 'none' }}>{label}</text>}
    </g>
  );
});

export function Legend() {
  const sw = (c, dash) => <svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" stroke={c} strokeWidth="3" strokeDasharray={dash} /></svg>;
  return (
    <ul aria-label="Legend" className="text-xs text-gray-400 flex flex-wrap gap-x-4 gap-y-1 justify-center mt-2">
      <li><span className="text-cyan-400">●</span> account</li><li><span className="text-red-400">●</span> analyst-confirmed fraud</li><li><span className="text-amber-400">●</span> medium-risk activity</li>
      <li><span className="text-purple-400">◆</span> transaction</li><li><span className="text-gray-400">▭</span> IP / device</li><li><span className="text-emerald-400">⌂</span> merchant</li><li><span className="text-cyan-300">▰</span> case</li>
      <li><span className="text-yellow-500">- -</span> common / private (not expanded)</li>
      <li className="flex items-center gap-1">{sw('#ef4444')} confirmed</li><li className="flex items-center gap-1">{sw('#fb7185')} link to confirmed account</li>
      <li className="flex items-center gap-1">{sw('#f97316')} suspected link</li><li className="flex items-center gap-1">{sw('#eab308', '5 4')} weak lead</li><li className="flex items-center gap-1">{sw('#4b5563')} activity</li>
    </ul>
  );
}

/**
 * Interactive graph: pan (drag), zoom (wheel / buttons), select (click / Enter), expand (double-click / E / details panel),
 * hover to highlight a node's neighbourhood. Every node is keyboard-focusable and has a text label.
 */
export default function RelationshipGraph({ graph, selectedId = null, markedIds = [], onSelect = () => {}, onExpand = () => {}, height }) {
  const posRef = useRef(new Map());
  const pos = useMemo(() => {
    const next = forceLayout(graph.nodes, graph.edges, posRef.current);
    return next;
  }, [graph.nodes, graph.edges]);
  useEffect(() => { posRef.current = pos; }, [pos]);

  const [view, setView] = useState(() => bounds(pos));
  const fitKey = useRef(null);
  const key = graph.seed ? JSON.stringify(graph.seed) : '';
  useEffect(() => { if (fitKey.current !== key) { fitKey.current = key; setView(bounds(pos)); } }, [key, pos]);

  const [hover, setHover] = useState(null);
  const hoverSet = useMemo(() => (hover ? neighbourSet(graph.edges, hover) : null), [hover, graph.edges]);
  const marked = useMemo(() => new Set(markedIds), [markedIds]);
  const svgRef = useRef(null); const drag = useRef(null);

  const zoom = useCallback((f, cx, cy) => setView((v) => {
    const w = Math.min(WIDTH * 4, Math.max(120, v.w / f)); const h = w * (HEIGHT / WIDTH);
    const px = cx ?? v.x + v.w / 2; const py = cy ?? v.y + v.h / 2;
    return { x: px - ((px - v.x) / v.w) * w, y: py - ((py - v.y) / v.h) * h, w, h };
  }), []);
  const toSvg = (e) => { const r = svgRef.current.getBoundingClientRect(); return [view.x + ((e.clientX - r.left) / r.width) * view.w, view.y + ((e.clientY - r.top) / r.height) * view.h]; };
  const onWheel = (e) => { e.preventDefault(); const [cx, cy] = toSvg(e); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, cx, cy); };
  useEffect(() => { // wheel needs a non-passive listener to prevent page scroll
    const el = svgRef.current; if (!el) return undefined;
    const h = (e) => onWheel(e); el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  });
  const onPointerDown = (e) => { if (e.button !== undefined && e.button !== 0) return; drag.current = { x: e.clientX, y: e.clientY, v: view, moved: false }; };
  const onPointerMove = (e) => {
    const d = drag.current; if (!d) return;
    const r = svgRef.current.getBoundingClientRect();
    const dx = ((e.clientX - d.x) / r.width) * d.v.w; const dy = ((e.clientY - d.y) / r.height) * d.v.h;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    setView({ ...d.v, x: d.v.x - dx, y: d.v.y - dy });
  };
  const endDrag = () => { drag.current = null; };
  const many = graph.nodes.length > 60;

  const edgeEls = useMemo(() => graph.edges.map((e) => {
    const a = pos.get(e.from); const b = pos.get(e.to);
    if (!a || !b) return null;
    const st = EDGE_STYLE[e.standing || (e.type === 'strong_link' ? 'suspected' : e.type === 'weak_lead' ? 'lead' : 'fact')];
    const dimmed = hoverSet && !(hoverSet.has(e.from) && hoverSet.has(e.to));
    return <line key={`${e.from}|${e.to}|${e.type}`} data-testid={`edge-${e.type}`} data-standing={e.standing} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={st.stroke} strokeWidth={st.width} strokeDasharray={st.dash} opacity={dimmed ? 0.1 : e.standing === 'fact' ? 0.6 : 1}><title>{edgeTitle(e)}</title></line>;
  }), [graph.edges, pos, hoverSet]);

  return (
    <figure className="relative">
      <div className="absolute right-2 top-2 z-10 flex gap-1" role="group" aria-label="Graph view controls">
        {[['Zoom in', ZoomIn, () => zoom(1.3)], ['Zoom out', ZoomOut, () => zoom(1 / 1.3)], ['Fit graph to view', Maximize2, () => setView(bounds(pos))]].map(([label, Icon, fn]) => (
          <button key={label} type="button" aria-label={label} title={label} onClick={fn} className="p-1.5 rounded bg-black/50 border border-white/10 text-gray-200 hover:bg-white/10"><Icon size={14} aria-hidden="true" /></button>))}
      </div>
      <svg ref={svgRef} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} role="group" aria-label={`Relationship graph: ${graph.nodes.length} nodes, ${graph.edges.length} links`}
        className="w-full bg-[#0a0f14] rounded-lg touch-none select-none" style={{ height: height || 'min(70vh, 620px)', cursor: drag.current ? 'grabbing' : 'grab' }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerLeave={endDrag} onClick={() => onSelect(null)}>
        <g>{edgeEls}</g>
        <g>{graph.nodes.map((n) => pos.get(n.id) && (
          <Node key={n.id} n={n} p={pos.get(n.id)} selected={selectedId === n.id} marked={marked.has(n.id)} dim={Boolean(hoverSet) && !hoverSet.has(n.id)}
            showLabel={!many || n.seed || selectedId === n.id || hover === n.id || n.type === 'account' || n.type === 'case'} onSelect={onSelect} onExpand={onExpand} onHover={setHover} />))}</g>
      </svg>
      <figcaption><Legend />
        <p className="sr-only">Use Tab to move between nodes, Enter to select one and E to expand it.</p></figcaption>
      {graph.truncated && <p className="text-xs text-yellow-300 text-center mt-1">Graph truncated at the node limit. Narrow it with the filters.</p>}
    </figure>
  );
}
