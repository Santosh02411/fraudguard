/**
 * Deterministic force-directed layout for the investigation graph.
 * - No randomness: the same graph always gives the same picture (initial positions come from a hash of the node id).
 * - Stable on expand: nodes that already have a position keep it (pinned at the start, then eased), new nodes start
 *   next to a neighbour, so the picture does not jump when an investigator expands a node.
 * - Cost is O(iterations * n^2); capped at ~150 nodes by the API, so it runs in a few milliseconds.
 */
export const WIDTH = 900;
export const HEIGHT = 620;

const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
const IDEAL = { uses: 70, made_by: 46, purchased_at: 80, contains: 52, investigated_in: 70, strong_link: 110, weak_lead: 150 };

export function forceLayout(nodes, edges, prev = new Map(), { iterations = 220 } = {}) {
  const cx = WIDTH / 2; const cy = HEIGHT / 2;
  const pos = new Map(); const pinned = new Set();
  const ids = nodes.map((n) => n.id);
  const known = new Set(ids);
  const nbrs = new Map(ids.map((id) => [id, []]));
  for (const e of edges) if (known.has(e.from) && known.has(e.to)) { nbrs.get(e.from).push(e.to); nbrs.get(e.to).push(e.from); }

  // seeds go in the middle, everything else starts on a hash-based spiral or beside an already-placed neighbour
  const seeds = nodes.filter((n) => n.seed);
  seeds.forEach((n, i) => { if (!prev.has(n.id)) pos.set(n.id, [cx + (i - (seeds.length - 1) / 2) * 60, cy]); });
  for (const n of nodes) {
    if (prev.has(n.id)) { pos.set(n.id, [...prev.get(n.id)]); pinned.add(n.id); }
  }
  const place = (n) => {
    const placed = nbrs.get(n.id).find((m) => pos.has(m));
    const a = hash(n.id) * Math.PI * 2; const r = 60 + hash(`${n.id}#`) * 40;
    const base = placed ? pos.get(placed) : [cx, cy];
    pos.set(n.id, [base[0] + r * Math.cos(a), base[1] + r * Math.sin(a)]);
  };
  // place in BFS order from what is already placed so neighbours land together
  let progress = true;
  while (nodes.some((n) => !pos.has(n.id)) && progress) {
    progress = false;
    for (const n of nodes) if (!pos.has(n.id) && nbrs.get(n.id).some((m) => pos.has(m))) { place(n); progress = true; }
  }
  for (const n of nodes) if (!pos.has(n.id)) place(n);

  const list = nodes.map((n) => ({ id: n.id, p: pos.get(n.id) }));
  const idx = new Map(list.map((n, i) => [n.id, i]));
  const links = edges.filter((e) => idx.has(e.from) && idx.has(e.to)).map((e) => ({ a: idx.get(e.from), b: idx.get(e.to), len: IDEAL[e.type] || 80 }));
  const n = list.length;
  const fx = new Float64Array(n); const fy = new Float64Array(n);
  for (let it = 0; it < iterations; it++) {
    const cool = 1 - it / iterations;
    fx.fill(0); fy.fill(0);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let dx = list[i].p[0] - list[j].p[0]; let dy = list[i].p[1] - list[j].p[1];
      let d2 = dx * dx + dy * dy;
      if (d2 > 90000) continue; // beyond 300px nodes do not push each other
      if (d2 < 1) { dx = hash(list[i].id) - 0.5; dy = hash(list[j].id) - 0.5; d2 = 1; }
      const d = Math.sqrt(d2); const f = 2600 / d2;
      fx[i] += (dx / d) * f; fy[i] += (dy / d) * f; fx[j] -= (dx / d) * f; fy[j] -= (dy / d) * f;
    }
    for (const l of links) {
      const A = list[l.a].p; const B = list[l.b].p;
      const dx = B[0] - A[0]; const dy = B[1] - A[1]; const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - l.len) * 0.04;
      fx[l.a] += (dx / d) * f; fy[l.a] += (dy / d) * f; fx[l.b] -= (dx / d) * f; fy[l.b] -= (dy / d) * f;
    }
    for (let i = 0; i < n; i++) {
      fx[i] += (cx - list[i].p[0]) * 0.004; fy[i] += (cy - list[i].p[1]) * 0.004; // gentle gravity keeps components on screen
      const k = pinned.has(list[i].id) ? 0.15 : 1; // already-placed nodes move only a little
      const step = 6 * cool + 0.3;
      const mag = Math.hypot(fx[i], fy[i]) || 1; const m = Math.min(mag, step * 4) / mag;
      list[i].p[0] += fx[i] * m * k; list[i].p[1] += fy[i] * m * k;
    }
  }
  const out = new Map();
  for (const l of list) out.set(l.id, [Math.min(WIDTH - 30, Math.max(30, l.p[0])), Math.min(HEIGHT - 30, Math.max(30, l.p[1]))]);
  return out;
}

/** Bounding box of positions, used for "fit to screen". */
export function bounds(pos, pad = 50) {
  if (!pos.size) return { x: 0, y: 0, w: WIDTH, h: HEIGHT };
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const [x, y] of pos.values()) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const w = Math.max(200, x1 - x0 + pad * 2); const h = Math.max(150, y1 - y0 + pad * 2);
  const r = WIDTH / HEIGHT; let W = w; let H = h;
  if (w / h > r) H = w / r; else W = h * r;
  return { x: (x0 + x1) / 2 - W / 2, y: (y0 + y1) / 2 - H / 2, w: W, h: H };
}

/** Which nodes are adjacent to `id` (for hover highlighting). */
export function neighbourSet(edges, id) {
  const s = new Set([id]);
  for (const e of edges) { if (e.from === id) s.add(e.to); else if (e.to === id) s.add(e.from); }
  return s;
}

/** Merge a newly fetched neighbourhood into the current graph without losing what is already shown. */
export function mergeGraphs(cur, add, limit = 300) {
  const nodes = new Map(cur.nodes.map((n) => [n.id, n]));
  let truncated = cur.truncated || add.truncated;
  for (const n of add.nodes) {
    if (nodes.has(n.id)) nodes.set(n.id, { ...n, ...nodes.get(n.id), seed: nodes.get(n.id).seed }); // keep what we know; the seed stays the seed
    else if (nodes.size < limit) nodes.set(n.id, { ...n, seed: false });
    else truncated = true;
  }
  const edges = new Map(cur.edges.map((e) => [`${e.from}|${e.to}|${e.type}`, e]));
  for (const e of add.edges) if (nodes.has(e.from) && nodes.has(e.to)) edges.set(`${e.from}|${e.to}|${e.type}`, e);
  return { ...cur, nodes: [...nodes.values()], edges: [...edges.values()], truncated, cautions: [...new Set([...(cur.cautions || []), ...(add.cautions || [])])] };
}
