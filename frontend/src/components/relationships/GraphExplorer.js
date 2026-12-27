import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { api } from '../../context/AuthContext';
import { LoadingState } from '../ui/States';
import RelationshipGraph, { nodeLabel } from './RelationshipGraph';
import GraphFilters, { EMPTY_FILTERS, filterParams, activeCount } from './GraphFilters';
import NodeDetails from './NodeDetails';
import GraphCasePanel from './GraphCasePanel';
import { mergeGraphs } from './graphLayout';

const seedKey = (s) => JSON.stringify(s);

/**
 * Fetches the graph for a seed (account, transaction or any node id) through the authorised API, lets the
 * investigator filter, expand, inspect evidence and open a case. Expansion merges into what is already shown.
 */
export default function GraphExplorer({ seed, caseTitle, children }) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [override, setOverride] = useState(null);
  const effective = override || seed;
  const [graph, setGraph] = useState(null);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const [forCase, setForCase] = useState([]);
  const [mode, setMode] = useState('graph');
  const [busy, setBusy] = useState(false);
  const reqId = useRef(0);

  useEffect(() => { setOverride(null); }, [seedKey(seed)]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = useMemo(() => ({ ...effective, depth: filters.depth, ...filterParams(filters) }), [effective, filters]);
  useEffect(() => {
    if (!effective) return;
    const me = ++reqId.current;
    setLoading(true); setError(''); setSelectedId(null); setExpanded(new Set()); setForCase([]);
    api.get('/relationships/graph', { params: query })
      .then((r) => { if (me === reqId.current) setGraph(r.data); })
      .catch((e) => { if (me === reqId.current) { setGraph(null); setError(e.response?.data?.error || 'Could not build the graph'); } })
      .finally(() => { if (me === reqId.current) setLoading(false); });
  }, [query, effective]);

  const expand = useCallback(async (id) => {
    if (expanded.has(id) || busy) return;
    setBusy(true); setError('');
    try {
      const { data } = await api.get('/relationships/graph', { params: { nodeId: id, depth: 1, ...filterParams(filters) } });
      setGraph((g) => (g ? mergeGraphs(g, data) : data));
      setExpanded((s) => new Set(s).add(id));
    } catch (e) { setError(e.response?.data?.error || 'Could not expand this node'); } finally { setBusy(false); }
  }, [expanded, busy, filters]);

  const focus = useCallback((id) => { if (graph?.nodes.some((n) => n.id === id)) setSelectedId(id); else setOverride({ nodeId: id }); }, [graph]);
  const toggleCase = useCallback((id) => setForCase((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])), []);
  const selected = graph?.nodes.find((n) => n.id === selectedId) || null;
  const counts = graph ? graph.nodes.reduce((m, n) => ({ ...m, [n.type]: (m[n.type] || 0) + 1 }), {}) : {};

  return (
    <div className="space-y-4">
      <GraphFilters value={filters} onChange={setFilters} hidden={graph?.hidden} />
      {override && <p className="text-xs text-gray-400">Showing the neighbourhood of {override.nodeId}. <button type="button" className="underline text-cyan-300" onClick={() => setOverride(null)}>Back to the original graph</button></p>}
      {error && <p role="alert" className="text-red-400 text-sm">{error}</p>}
      {loading && !graph && <LoadingState label="Building graph..." rows={3} />}
      {graph && (
        <div className="grid lg:grid-cols-[minmax(0,1fr),20rem] gap-4 items-start">
          <div className="min-w-0 space-y-2" aria-busy={loading || busy}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
              <span>{Object.entries(counts).map(([k, v]) => `${v} ${k}${v === 1 ? '' : 's'}`).join(' · ')}{activeCount(filters) ? ` · ${activeCount(filters)} filter(s) active` : ''}{loading ? ' · updating…' : ''}</span>
              <span role="group" aria-label="View" className="inline-flex rounded-lg border border-white/10 overflow-hidden">
                {[['graph', 'Graph'], ['table', 'Table']].map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={`px-3 py-1 ${mode === k ? 'bg-cyan-500/10 text-cyan-300' : 'text-gray-300 hover:bg-white/5'}`}>{l}</button>)}
              </span>
            </div>
            {mode === 'graph'
              ? <RelationshipGraph graph={graph} selectedId={selectedId} markedIds={forCase} onSelect={setSelectedId} onExpand={expand} />
              : <GraphTable graph={graph} selectedId={selectedId} onSelect={setSelectedId} />}
            <ul className="text-xs text-gray-500 space-y-0.5">{(graph.cautions || []).map((c) => <li key={c}>{c}</li>)}</ul>
          </div>
          <div role="group" className="space-y-4 rounded-xl border border-white/10 bg-[#111820] p-3 min-w-0" aria-label="Investigation panel">
            <NodeDetails node={selected} expanded={selected ? expanded.has(selected.id) : false} onExpand={expand} onFocus={focus} onToggleSelect={toggleCase} selectedForCase={forCase} />
            <hr className="border-white/10" />
            <GraphCasePanel graph={graph} selected={forCase} onClear={() => setForCase([])} defaultTitle={caseTitle} />
          </div>
        </div>)}
      {typeof children === 'function' ? children(graph) : children}
    </div>
  );
}

function GraphTable({ graph, selectedId, onSelect }) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  return (
    <div className="space-y-4 max-h-[70vh] overflow-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">Nodes</caption>
        <thead><tr className="text-left text-xs text-gray-400"><th scope="col" className="p-2">Node</th><th scope="col">Type</th><th scope="col">Details</th></tr></thead>
        <tbody>{graph.nodes.map((n) => (
          <tr key={n.id} className={`border-t border-white/5 ${selectedId === n.id ? 'bg-cyan-500/5' : ''}`}>
            <td className="p-2"><button type="button" className="text-cyan-300 hover:underline text-left" onClick={() => onSelect(n.id)}>{n.label}</button></td>
            <td className="text-gray-300">{n.type}</td><td className="text-gray-400 text-xs">{nodeLabel(n).replace(/^[^:]*:?\s?/, '')}</td></tr>))}</tbody>
      </table>
      <table className="w-full text-sm">
        <caption className="sr-only">Links</caption>
        <thead><tr className="text-left text-xs text-gray-400"><th scope="col" className="p-2">From</th><th scope="col">To</th><th scope="col">Relationship</th><th scope="col">Standing</th></tr></thead>
        <tbody>{graph.edges.map((e) => (
          <tr key={`${e.from}|${e.to}|${e.type}`} className="border-t border-white/5 text-gray-200">
            <td className="p-2">{byId.get(e.from)?.label}</td><td>{byId.get(e.to)?.label}</td><td>{e.type.replace('_', ' ')}</td>
            <td className="text-xs text-gray-400">{{ confirmed: 'confirmed fraud', near_confirmed: 'link to a confirmed-fraud account', suspected: 'suspected', lead: 'weak lead', fact: 'recorded activity' }[e.standing] || ''}</td></tr>))}</tbody>
      </table>
    </div>
  );
}
