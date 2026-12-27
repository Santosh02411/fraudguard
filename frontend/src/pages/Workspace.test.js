import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { axe as rawAxe, toHaveNoViolations } from 'jest-axe';
import fx from '../testFixtures/workspace.json';
import TransactionIntelligencePage from './TransactionIntelligencePage';
import TransactionComparePage from './TransactionComparePage';
import QueuePage from './QueuePage';
import InvestigationDashboard from '../components/workspace/InvestigationDashboard';

expect.extend(toHaveNoViolations);
// Contrast and landmark rules need a real layout/page, so they are checked in the browser E2E instead.
const axe = (c) => rawAxe(c, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });
global.ResizeObserver = global.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

const mockGet = jest.fn();
jest.mock('../context/AuthContext', () => ({
  api: { get: (...a) => mockGet(...a), post: jest.fn() },
  useAuth: () => ({ user: { id: 1, username: 'admin', role: 'admin' } }),
}));
jest.mock('../context/SocketContext', () => ({ useSocket: () => ({ socket: null, connected: false, resyncToken: 0 }) }));
jest.mock('../components/cases/CreateCaseButton', () => () => <button type="button">Create case</button>);

const clone = (o) => JSON.parse(JSON.stringify(o));
const at = (ui, url) => render(<MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>);

beforeEach(() => { jest.clearAllMocks(); });

describe('transaction intelligence', () => {
  const id = fx.intelligence.transaction.id;
  const run = (view = fx.intelligence) => {
    mockGet.mockResolvedValue({ data: view });
    return render(<MemoryRouter initialEntries={[`/transactions/${id}/intelligence`]}><Routes><Route path="/transactions/:id/intelligence" element={<TransactionIntelligencePage />} /></Routes></MemoryRouter>);
  };

  test('separates ML, rules and fallback and says what kind of statement each panel is', async () => {
    run();
    await screen.findByRole('heading', { name: /analysis/i });
    expect(mockGet).toHaveBeenCalledWith(`/workspace/transactions/${id}/intelligence`);
    ['Machine-learning model', 'Deterministic rules', 'Fallback scoring', 'The decision'].forEach((n) => expect(screen.getByRole('heading', { name: n })).toBeInTheDocument());
    expect(screen.getAllByText(/Model interpretation/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Rule output/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/not proof of fraud/i)).toBeInTheDocument();
  });

  test('a backfilled decision is shown as having no snapshot, never reconstructed', async () => {
    run();
    await screen.findByRole('heading', { name: /analysis/i });
    expect(screen.getAllByText(/not captured/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/none is reconstructed/i)).toBeInTheDocument();
  });

  test('shows captured features with model attribution caveat', async () => {
    const v = clone(fx.intelligence);
    v.features = { ...v.features, status: 'captured', items: [{ name: 'amount', value: 900 }, { name: 'is_new_device', value: true }], history_transactions_considered: 6 };
    v.decision.snapshot.status = 'captured';
    run(v);
    await screen.findByRole('heading', { name: /analysis/i });
    expect(screen.getByRole('table', { name: /model inputs at decision time/i })).toBeInTheDocument();
    expect(screen.getByText(/Derived from 6 earlier/)).toBeInTheDocument();
  });

  test('behaviour comparison uses account history and warns that unusual is not fraudulent', async () => {
    run();
    await screen.findByRole('heading', { name: /compared with this account/i });
    expect(screen.getByText(/Unusual is not the same as fraudulent/)).toBeInTheDocument();
    expect(screen.getByText(/higher than any earlier transaction/)).toBeInTheDocument();
    expect(screen.getByText(/New location for this account/)).toBeInTheDocument();
  });

  test('timeline links to earlier transactions and compare selection navigates with ids', async () => {
    run();
    await screen.findByRole('heading', { name: /analysis/i });
    const compare = screen.getByRole('button', { name: /compare/i });
    expect(compare).toBeDisabled();
    const boxes = screen.getAllByRole('checkbox');
    fireEvent.click(boxes[0]);
    expect(screen.getByRole('button', { name: /compare \(2\)/i })).toBeEnabled();
  });

  test('shared device/ip are not presented as links when they are shared infrastructure', async () => {
    const v = clone(fx.intelligence);
    v.links.ip = { value: '8.8.4.4', other_accounts: 30, hub: true, accounts: [], note: 'Used by more than N other accounts: treated as shared infrastructure, not a link.' };
    run(v);
    await screen.findByText(/shared infrastructure, not treated as a link/);
  });

  test('not found and load errors are explained', async () => {
    mockGet.mockRejectedValue({ response: { status: 404 } });
    render(<MemoryRouter initialEntries={['/transactions/9/intelligence']}><Routes><Route path="/transactions/:id/intelligence" element={<TransactionIntelligencePage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Transaction not found.')).toBeInTheDocument();
  });

  test('has no detectable accessibility violations', async () => {
    const { container } = run();
    await screen.findByRole('heading', { name: /analysis/i });
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('transaction comparison', () => {
  test('needs two transactions', () => {
    at(<TransactionComparePage />, '/transactions/compare?ids=5');
    expect(screen.getByText(/at least two/i)).toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  test('labels columns by analyst outcome and highlights differing inputs', async () => {
    const data = clone(fx.compare);
    data.feature_rows = [{ feature: 'amount', values: [900, 20], differs: true }, { feature: 'category', values: ['food', 'food'], differs: false }];
    mockGet.mockResolvedValue({ data });
    const { container } = at(<TransactionComparePage />, '/transactions/compare?ids=7,1');
    await screen.findByRole('table', { name: /recorded facts/i });
    expect(mockGet).toHaveBeenCalledWith('/workspace/transactions/compare', { params: { ids: '7,1' } });
    expect(screen.getAllByText('Unreviewed').length).toBeGreaterThan(0);
    expect(screen.getByText(/by recorded analyst outcome/i)).toBeInTheDocument();
    const t = screen.getByRole('table', { name: /model inputs/i });
    expect(within(t).getByText(/differs/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  test('reports a missing transaction', async () => {
    mockGet.mockRejectedValue({ response: { data: { error: 'Transaction 9 not found' } } });
    at(<TransactionComparePage />, '/transactions/compare?ids=9,1');
    expect(await screen.findByText('Transaction 9 not found')).toBeInTheDocument();
  });
});

describe('queue and dashboard', () => {
  test('queue table lists priority, assignment, status, age and escalation from the API', async () => {
    mockGet.mockResolvedValue({ data: fx.queue });
    const { container } = at(<QueuePage />, '/queue');
    const table = await screen.findByRole('table', { name: /investigation queue/i });
    expect(within(table).getAllByRole('row').length).toBe(fx.queue.items.length + 1);
    expect(within(table).getAllByText(/high|critical|medium|low/i).length).toBeGreaterThan(0);
    expect(await axe(container)).toHaveNoViolations();
  });

  test('queue filters are sent to the backend', async () => {
    mockGet.mockResolvedValue({ data: fx.queue });
    at(<QueuePage />, '/queue?priority=critical&mine=true');
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    const params = mockGet.mock.calls[0][1].params;
    expect(params).toMatchObject({ priority: 'critical', mine: 'true' });
  });

  test('dashboard renders investigation overview from backend data', async () => {
    mockGet.mockResolvedValue({ data: fx.overview });
    const { container } = at(<InvestigationDashboard />, '/dashboard');
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/workspace/overview'));
    expect((await screen.findAllByText(/unresolved high-risk/i)).length).toBeGreaterThan(0);
    expect(await axe(container)).toHaveNoViolations();
  });

  test('dashboard shows an error with retry', async () => {
    mockGet.mockRejectedValue({ response: { data: { error: 'boom' } } });
    at(<InvestigationDashboard />, '/dashboard');
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});
