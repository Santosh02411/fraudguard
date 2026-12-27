import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RelationshipsPage from './RelationshipsPage';
import RelationshipGraph from '../components/relationships/RelationshipGraph';
import { forceLayout, mergeGraphs, WIDTH, HEIGHT } from '../components/relationships/graphLayout';
import { selectionItems } from '../components/relationships/GraphCasePanel';
import { axe as rawAxe, toHaveNoViolations } from 'jest-axe';

expect.extend(toHaveNoViolations);
const axe = (c) => rawAxe(c, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });

const mockGet = jest.fn(); const mockPost = jest.fn();
jest.mock('../context/AuthContext', () => ({ api: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a) } }));

const cluster = (o = {}) => ({
  cluster_id: 'c4', size: 3, risk_score: 72, risk_band: 'high', corroborated: true, reasons: ['1 of 3 accounts have analyst-confirmed fraud', 'coordinated burst: 7 transactions from 2 accounts within 10 minutes'],
  members: [{ user_id: 4, username: 'ring_a', confirmed_fraud: true, unresolved_alerts: 0 }, { user_id: 5, username: 'ring_b', confirmed_fraud: false, unresolved_alerts: 2 }, { user_id: 6, username: 'ring_c', confirmed_fraud: false, unresolved_alerts: 0 }],
  exposure_amount: 410.5, shared_ips: [{ value: '198.51.100.7', accounts: 3 }], shared_devices: [], open_alert_ids: [11, 12],
  signals: { burst: { txns: 7, accounts: 2, start: '2026-10-20T10:00:00Z', end: '2026-10-20T10:08:00Z' }, repeated_small: [{ user_id: 5, txns: 6 }], accounts_created_together: 3 },
  caveats: ['A review priority, not a finding of fraud.'], ...o,
});
const graph = (o = {}) => ({
  seed: { user_id: 4 }, depth: 1, truncated: false, cluster: null, cautions: [],
  nodes: [
    { id: 'u4', type: 'account', user_id: 4, label: 'ring_a', level: 0, seed: true, confirmed_fraud: true },
    { id: 'i:198.51.100.7', type: 'ip', label: '198.51.100.7', level: 1, accounts: 2 },
    { id: 'i:203.0.113.9', type: 'ip', label: '203.0.113.9', level: 1, accounts: 40, common: true, note: 'used by 40 accounts: shared infrastructure, not expanded' },
    { id: 'u5', type: 'account', user_id: 5, label: 'ring_b', level: 1 },
  ],
  edges: [{ from: 'u4', to: 'i:198.51.100.7', type: 'uses', transactions: 3 }, { from: 'u5', to: 'i:198.51.100.7', type: 'uses', transactions: 1 }, { from: 'u4', to: 'u5', type: 'strong_link', strength: 0.85, evidence: ['ip', 'device'] }, { from: 'u4', to: 'u6', type: 'weak_lead', strength: 0.5, evidence: ['ip'] }], ...o,
});

let nodeDetail = { id: 'u4', type: 'account', label: 'ring_a', user_id: 4, member_since: '2026-01-01T00:00:00Z', activity: { transactions: 5, volume: 120, last_at: '2026-10-20T10:00:00Z', window_days: 30 }, analyst_verdicts: { confirmed_fraud: 1 }, confirmed_fraud: true, open_alerts: 0, cluster: null, links: [{ with: 'u5', username: 'ring_b', strength: 0.85, strong: true, evidence: [{ type: 'ip', value: '198.51.100.7', shared_by_accounts: 2 }, { type: 'device', value: 'abc123…', shared_by_accounts: 2 }] }], actions: { profile: '/customer-profiles?user=4' }, caveats: ['Links are review priorities.'] };

function setup(url = '/relationships', { clusters = [cluster()], g = graph() } = {}) {
  mockGet.mockImplementation((u) => {
    if (u === '/relationships/clusters') return Promise.resolve({ data: { clusters, suppressed_identifiers: { ips: 2, devices: 5 } } });
    if (u === '/relationships/signals') return Promise.resolve({ data: { definition: '5+ transactions of $5 or less within 60 minutes', repeated_small: [{ user_id: 5, username: 'ring_b', txns: 6, merchants: 6, total: 9, start: '2026-10-20T10:00:00Z' }] } });
    if (u === '/relationships/graph') return Promise.resolve({ data: g });
    if (u === '/relationships/node') return Promise.resolve({ data: nodeDetail });
    if (u === '/investigations') return Promise.resolve({ data: { cases: [{ id: 7, title: 'Existing ring case', status: 'open', version: 3 }] } });
    return Promise.reject(new Error(u));
  });
  return render(<MemoryRouter initialEntries={[url]}><RelationshipsPage /></MemoryRouter>);
}
beforeEach(() => { jest.clearAllMocks(); mockPost.mockResolvedValue({ data: { investigation: { id: 1 } } }); });

test('lists clusters with score, reasons and the ignored-infrastructure disclosure', async () => {
  setup();
  expect(await screen.findByText('3 accounts')).toBeInTheDocument();
  expect(screen.getByText(/high 72/)).toBeInTheDocument();
  expect(screen.getByText(/Currently ignored as shared infrastructure: 2 IP\(s\), 5 device\(s\)/)).toBeInTheDocument();
  expect(screen.getByText(/innocent explanations/)).toBeInTheDocument();
});

test('selecting a cluster loads its graph and itemised evidence, and offers a case from its open alerts', async () => {
  setup();
  fireEvent.click(await screen.findByRole('button', { name: /3 accounts/ }));
  const detail = await screen.findByTestId('cluster-detail');
  expect(within(detail).getByText(/coordinated burst: 7 transactions/)).toBeInTheDocument();
  expect(within(detail).getByText(/Burst: 7 transactions from 2 accounts/)).toBeInTheDocument();
  expect(within(detail).getByText(/3 accounts were created within 48 hours/)).toBeInTheDocument();
  await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/relationships/graph', { params: { userId: 4, depth: 1 } }));
  expect(await screen.findByRole('group', { name: /Relationship graph: 4 nodes, 4 links/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Open case from 2 open alert/ })).toBeInTheDocument();
});

test('a cluster without open alerts says so instead of offering an empty case', async () => {
  setup('/relationships', { clusters: [cluster({ open_alert_ids: [] })] });
  fireEvent.click(await screen.findByRole('button', { name: /3 accounts/ }));
  expect(await screen.findByText(/No open alerts to build a case from/)).toBeInTheDocument();
});

test('shared-infrastructure-only clusters are labelled as such', async () => {
  setup('/relationships', { clusters: [cluster({ corroborated: false, risk_band: 'watch', risk_score: 40 })] });
  fireEvent.click(await screen.findByRole('button', { name: /3 accounts/ }));
  expect(await screen.findByText('shared infrastructure only')).toBeInTheDocument();
});

test('opening from a transaction shows its neighbourhood directly, and a non-clustered account is explained', async () => {
  setup('/relationships?transactionId=21');
  expect(await screen.findByText('Around transaction #21')).toBeInTheDocument();
  await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/relationships/graph', { params: { transactionId: '21', depth: 1 } }));
  expect(await screen.findByText(/not part of a strongly linked cluster/)).toBeInTheDocument();
});

test('graph errors are shown, not swallowed', async () => {
  mockGet.mockImplementation((u) => (u === '/relationships/graph' ? Promise.reject({ response: { data: { error: 'Transaction or account not found' } } }) : Promise.resolve({ data: { clusters: [], signals: [], repeated_small: [] } })));
  render(<MemoryRouter initialEntries={['/relationships?transactionId=999']}><RelationshipsPage /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Transaction or account not found');
});

test('repeated small transactions tab', async () => {
  setup();
  fireEvent.click(await screen.findByRole('tab', { name: /Repeated small/ }));
  expect(await screen.findByText(/5\+ transactions of \$5 or less/)).toBeInTheDocument();
  expect(screen.getByText('ring_b')).toBeInTheDocument();
});

describe('graph rendering', () => {
  test('strong links are solid, weak leads dashed; common identifiers are marked; edges to missing nodes are skipped', () => {
    render(<RelationshipGraph graph={graph()} />);
    expect(screen.getAllByTestId('edge-strong_link')).toHaveLength(1);
    expect(screen.queryByTestId('edge-weak_lead')).toBeNull(); // u6 is not on the graph
    expect(screen.getByTestId('edge-strong_link')).toHaveAttribute('stroke-width', '3');
    expect(screen.getByTestId('node-i:203.0.113.9')).toHaveAttribute('aria-label', expect.stringMatching(/shared infrastructure, not expanded/));
    expect(screen.getByTestId('node-u4')).toHaveAttribute('aria-label', expect.stringMatching(/analyst-confirmed fraud/));
  });
  test('confirmed fraud, links to confirmed accounts, suspected links and weak leads are styled apart', () => {
    const g = graph({ nodes: [...graph().nodes, { id: 'u6', type: 'account', user_id: 6, label: 'ring_c' }, { id: 't9', type: 'transaction', transaction_id: 9, label: 'Txn #9 $5.00', verdict: 'confirmed_fraud', risk_level: 'high', user_id: 5 }],
      edges: [{ from: 'u4', to: 'u5', type: 'strong_link', standing: 'near_confirmed', strength: 0.8, evidence: ['ip', 'device'] }, { from: 'u4', to: 'u6', type: 'weak_lead', standing: 'lead', strength: 0.5, evidence: ['ip'] }, { from: 't9', to: 'u5', type: 'made_by', standing: 'confirmed' }, { from: 'u5', to: 'u6', type: 'strong_link', standing: 'suspected', strength: 0.8, evidence: ['ip', 'device'] }] });
    render(<RelationshipGraph graph={g} />);
    const stroke = (st) => document.querySelector(`[data-standing="${st}"]`).getAttribute('stroke');
    expect(new Set(['confirmed', 'near_confirmed', 'suspected', 'lead'].map(stroke)).size).toBe(4);
    expect(document.querySelector('[data-standing="lead"]')).toHaveAttribute('stroke-dasharray');
    expect(screen.getByRole('list', { name: 'Legend' })).toHaveTextContent(/suspected link.*weak lead/s);
  });
  test('layout is deterministic, in bounds, with no two nodes on top of each other', () => {
    const g = { nodes: Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, type: 'account', seed: i === 0 })), edges: Array.from({ length: 59 }, (_, i) => ({ from: `n${Math.floor(i / 3)}`, to: `n${i + 1}`, type: 'uses' })) };
    const a = forceLayout(g.nodes, g.edges); const b = forceLayout(g.nodes, g.edges);
    expect([...a]).toEqual([...b]);
    const pts = [...a.values()];
    pts.forEach(([x, y]) => { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(WIDTH); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(HEIGHT); });
    let min = Infinity; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) min = Math.min(min, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]));
    expect(min).toBeGreaterThan(8);
  });
  test('expanding keeps existing nodes roughly where they were', () => {
    const base = graph(); const before = forceLayout(base.nodes, base.edges);
    const grown = mergeGraphs(base, { nodes: [{ id: 'u9', type: 'account', user_id: 9, label: 'new' }], edges: [{ from: 'u9', to: 'i:198.51.100.7', type: 'uses' }] });
    const after = forceLayout(grown.nodes, grown.edges, before);
    for (const n of base.nodes) { const [x0, y0] = before.get(n.id); const [x1, y1] = after.get(n.id); expect(Math.hypot(x1 - x0, y1 - y0)).toBeLessThan(120); }
    expect(after.has('u9')).toBe(true);
  });
  test('merging never duplicates nodes or edges, keeps the seed, and respects the node cap', () => {
    const base = graph();
    const m = mergeGraphs(base, { nodes: [{ id: 'u4', type: 'account', label: 'ring_a', seed: false }, { id: 'u7', type: 'account', label: 'x' }], edges: base.edges.slice(0, 2) });
    expect(m.nodes.filter((n) => n.id === 'u4')).toHaveLength(1); expect(m.nodes.find((n) => n.id === 'u4').seed).toBe(true);
    expect(m.edges).toHaveLength(base.edges.length);
    const capped = mergeGraphs(base, { nodes: [{ id: 'z1', type: 'ip', label: 'z' }, { id: 'z2', type: 'ip', label: 'z' }], edges: [] }, base.nodes.length + 1);
    expect(capped.nodes).toHaveLength(base.nodes.length + 1); expect(capped.truncated).toBe(true);
  });
  test('nodes are keyboard operable: Enter selects, E expands', () => {
    const onSelect = jest.fn(); const onExpand = jest.fn();
    render(<RelationshipGraph graph={graph()} onSelect={onSelect} onExpand={onExpand} />);
    const node = screen.getByTestId('node-u5'); node.focus();
    fireEvent.keyDown(node, { key: 'Enter' }); expect(onSelect).toHaveBeenCalledWith('u5');
    fireEvent.keyDown(node, { key: 'e' }); expect(onExpand).toHaveBeenCalledWith('u5');
    fireEvent.doubleClick(node); expect(onExpand).toHaveBeenCalledTimes(2);
  });
  test('shows a truncation warning and has no accessibility violations', async () => {
    const { container } = render(<RelationshipGraph graph={graph({ truncated: true })} />);
    expect(screen.getByText(/Graph truncated/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('interactive investigation', () => {
  const rich = () => graph({
    nodes: [
      { id: 'u4', type: 'account', user_id: 4, label: 'ring_a', seed: true, confirmed_fraud: true, risk_level: 'high', cases: [] },
      { id: 'u5', type: 'account', user_id: 5, label: 'ring_b', risk_level: 'medium', cases: [] },
      { id: 't11', type: 'transaction', transaction_id: 11, alert_id: 3, resolved: false, user_id: 4, label: 'Txn #11 $90.00', risk_level: 'high' },
      { id: 't12', type: 'transaction', transaction_id: 12, alert_id: null, user_id: 5, label: 'Txn #12 $20.00', risk_level: 'medium' },
      { id: 'i:198.51.100.7', type: 'ip', label: '198.51.100.7', accounts: 2 },
      { id: 'i:203.0.113.9', type: 'ip', label: '203.0.113.9', accounts: 40, common: true, note: 'used by 40 accounts: shared infrastructure, not expanded' },
    ],
    edges: [{ from: 'u4', to: 'i:198.51.100.7', type: 'uses', standing: 'fact' }, { from: 'u5', to: 'i:198.51.100.7', type: 'uses', standing: 'fact' }, { from: 'u4', to: 'u5', type: 'strong_link', standing: 'near_confirmed', strength: 0.85, evidence: ['ip', 'device'] }, { from: 't11', to: 'u4', type: 'made_by', standing: 'fact' }, { from: 't12', to: 'u5', type: 'made_by', standing: 'fact' }],
    hidden: { by_type: 2, by_risk: 0, by_time: 1, by_case_status: 0 },
  });
  const open = () => { setup('/relationships?userId=4', { g: rich() }); };

  test('filters are applied through the API and reset; hidden counts are disclosed', async () => {
    open();
    await screen.findByRole('group', { name: /Relationship graph/ });
    expect(screen.getByText(/Filters are hiding 2 by node type, 1 by time range/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Minimum risk'), { target: { value: 'high' } });
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/relationships/graph', { params: { userId: 4, depth: 1, minRisk: 'high' } }));
    fireEvent.click(screen.getByLabelText('Merchants')); // unchecking one type sends the remaining ones
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/relationships/graph', { params: expect.objectContaining({ types: expect.stringMatching(/^account,/), minRisk: 'high' }) }));
    expect(mockGet.mock.calls.filter((c) => c[0] === '/relationships/graph').pop()[1].params.types).not.toMatch(/merchant/);
    fireEvent.change(screen.getByLabelText('Transactions from'), { target: { value: '2026-10-01' } });
    fireEvent.change(screen.getByLabelText('Investigation status'), { target: { value: 'open' } });
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/relationships/graph', { params: expect.objectContaining({ from: '2026-10-01', caseStatus: 'open' }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    await waitFor(() => expect(mockGet.mock.calls.filter((c) => c[0] === '/relationships/graph').pop()[1]).toEqual({ params: { userId: 4, depth: 1 } }));
  });

  test('an end date before the start date is flagged', async () => {
    open(); await screen.findByRole('group', { name: /Relationship graph/ });
    fireEvent.change(screen.getByLabelText('Transactions from'), { target: { value: '2026-10-10' } });
    fireEvent.change(screen.getByLabelText('to'), { target: { value: '2026-10-01' } });
    expect(await screen.findByText(/start date is after the end date/)).toBeInTheDocument();
  });

  test('selecting a node shows its details and the evidence behind its links, with caveats', async () => {
    open(); fireEvent.click(await screen.findByTestId('node-u4'));
    const panel = await screen.findByRole('region', { name: 'Node details' });
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/relationships/node', { params: { id: 'u4' } }));
    expect(await within(panel).findByText(/Analyst verdicts/)).toBeInTheDocument();
    expect(within(panel).getByText(/confirmed fraud: 1/)).toBeInTheDocument();
    expect(within(panel).getByText(/same IP address, same device identifier/)).toBeInTheDocument();
    expect(within(panel).getByText('Links are review priorities.')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Customer profile' })).toHaveAttribute('href', '/customer-profiles?user=4');
  });

  test('expanding merges the neighbourhood and cannot be done for shared infrastructure', async () => {
    open(); fireEvent.click(await screen.findByTestId('node-i:198.51.100.7'));
    const added = { seed: { node_id: 'i:198.51.100.7' }, truncated: false, cautions: [], nodes: [{ id: 'u9', type: 'account', user_id: 9, label: 'ring_z' }], edges: [{ from: 'u9', to: 'i:198.51.100.7', type: 'uses', standing: 'fact' }] };
    mockGet.mockImplementation((u, o) => (u === '/relationships/graph' && o?.params?.nodeId ? Promise.resolve({ data: added }) : u === '/relationships/graph' ? Promise.resolve({ data: rich() }) : u === '/relationships/node' ? Promise.resolve({ data: { ...nodeDetail, type: 'ip', id: 'i:198.51.100.7', label: '198.51.100.7', accounts: 2, links: [], caveats: [] } }) : Promise.resolve({ data: { cases: [] } })));
    fireEvent.click(await screen.findByRole('button', { name: 'Expand connections' }));
    expect(await screen.findByTestId('node-u9')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith('/relationships/graph', { params: { nodeId: 'i:198.51.100.7', depth: 1 } });
    expect(screen.getByTestId('node-u4')).toBeInTheDocument(); // nothing was lost
    fireEvent.click(screen.getByTestId('node-i:203.0.113.9'));
    expect(await screen.findByRole('button', { name: /Not expandable/ })).toBeDisabled();
  });

  test('selecting an account and a transaction builds a case from the transactions and alerts, never from the account itself', async () => {
    open(); fireEvent.click(await screen.findByTestId('node-t12'));
    fireEvent.click(await screen.findByRole('button', { name: 'Select for a case' }));
    fireEvent.click(screen.getByTestId('node-u4'));
    fireEvent.click(await screen.findByRole('button', { name: 'Select for a case' }));
    expect(await screen.findByText(/2 selected · 2 transaction\(s\), 1 with an open alert/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create new case' }));
    fireEvent.change(screen.getByLabelText('Case title'), { target: { value: 'Ring review' } });
    fireEvent.click(screen.getByRole('button', { name: /Create from 2 item/ }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/investigations', { title: 'Ring review', alertIds: [3], transactionIds: [12] }));
  });

  test('adding the selection to an existing open case', async () => {
    open(); fireEvent.click(await screen.findByTestId('node-t12'));
    fireEvent.click(await screen.findByRole('button', { name: 'Select for a case' }));
    mockPost.mockResolvedValueOnce({ data: { added: 1 } });
    fireEvent.change(await screen.findByLabelText('or add to'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/investigations/7/items', { alertIds: [], transactionIds: [12], version: 3 }));
    expect(await screen.findByText(/Added 1 item\(s\) to case #7/)).toBeInTheDocument();
  });

  test('an item already in another case is reported with a link', async () => {
    open(); fireEvent.click(await screen.findByTestId('node-t12'));
    fireEvent.click(await screen.findByRole('button', { name: 'Select for a case' }));
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'Already in case #4', details: { code: 'ITEM_IN_OTHER_CASE', caseId: 4 } } } });
    fireEvent.change(await screen.findByLabelText('or add to'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add selection' }));
    expect(await screen.findByRole('link', { name: 'Open case #4' })).toBeInTheDocument();
  });

  test('selectionItems ignores accounts without suspicious transactions and resolved alerts go in as transactions', () => {
    const g = { nodes: [{ id: 'u1', type: 'account', user_id: 1 }, { id: 't1', type: 'transaction', transaction_id: 1, user_id: 2, alert_id: 8, resolved: true }, { id: 'u2', type: 'account', user_id: 2 }] };
    expect(selectionItems(g, ['u1'])).toMatchObject({ count: 0 });
    expect(selectionItems(g, ['u2', 't1'])).toEqual({ alertIds: [], transactionIds: [1], count: 1 });
  });

  test('table view lists every node and relationship with its standing, and passes axe', async () => {
    open(); await screen.findByRole('group', { name: /Relationship graph/ });
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    const links = screen.getByRole('table', { name: 'Links' });
    expect(within(links).getByText('link to a confirmed-fraud account')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Nodes' })).getAllByRole('row').length).toBe(rich().nodes.length + 1);
    expect(await axe(document.body)).toHaveNoViolations();
  });

  test('graph errors from expansion are shown', async () => {
    open(); fireEvent.click(await screen.findByTestId('node-i:198.51.100.7'));
    mockGet.mockImplementation((u, o) => (u === '/relationships/graph' && o?.params?.nodeId ? Promise.reject({ response: { data: { error: 'Node not found' } } }) : Promise.resolve({ data: nodeDetail })));
    fireEvent.click(await screen.findByRole('button', { name: 'Expand connections' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Node not found');
  });
});
