/**
 * Automated accessibility checks (axe) on the shared building blocks and the main investigation pages.
 * axe finds structural problems: missing names/labels, bad ARIA, invalid roles, duplicate ids. It cannot judge colour
 * contrast in jsdom (disabled below) or keyboard flow beyond what the unit tests exercise, so this complements, and
 * does not replace, a manual pass with a screen reader.
 */
import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { axe, toHaveNoViolations } from 'jest-axe';
import { LoadingState, ErrorState, EmptyState } from './components/ui/States';
import Pagination from './components/ui/Pagination';
import { DialogProvider, useDialogs } from './context/DialogContext';
import { NotificationProvider, useNotifications } from './context/NotificationContext';
import CasesPage from './pages/CasesPage';
import FeedbackPage from './pages/FeedbackPage';

expect.extend(toHaveNoViolations);
const AXE = { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } };
const check = async (container) => expect(await axe(container, AXE)).toHaveNoViolations();

const mockGet = jest.fn(); const mockPost = jest.fn();
jest.mock('./context/AuthContext', () => ({ api: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a), patch: jest.fn(), delete: jest.fn() }, useAuth: () => ({ user: { id: 1, role: 'admin', username: 'admin' } }) }));

test('loading, error and empty states', async () => {
  const { container } = render(<div><LoadingState rows={3} /><LoadingState label="Loading alerts" /><ErrorState message="Boom" onRetry={() => {}} /><EmptyState title="No alerts" subtitle="All clear" /></div>);
  await check(container);
  expect(screen.getByRole('alert')).toHaveTextContent('Boom');
});

test('pagination', async () => {
  const { container } = render(<Pagination pagination={{ page: 2, limit: 20, total: 45, total_pages: 3 }} onPageChange={() => {}} label="alerts" />);
  await check(container);
});

test('confirm and prompt dialogs, plus a toast', async () => {
  let d; let n;
  function P() { d = useDialogs(); n = useNotifications(); return null; }
  const { container } = render(<NotificationProvider><DialogProvider><P /></DialogProvider></NotificationProvider>);
  act(() => { n.error('Something failed'); d.prompt({ title: 'Reason for escalating', body: 'Recorded.', minLength: 5, danger: true }); });
  await check(container);
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Reason for escalating');
});

test('cases list page', async () => {
  mockGet.mockResolvedValue({ data: { cases: [{ id: 7, title: 'Ring', status: 'open', priority: 'high', assignee_username: null, updated_at: '2026-10-20 10:00:00', alert_count: 2, transaction_count: 3 }], pagination: { page: 1, limit: 20, total: 1, total_pages: 1 } } });
  const { container } = render(<MemoryRouter><CasesPage /></MemoryRouter>);
  await screen.findByText(/Ring/);
  await check(container);
});

test('feedback page (label review + retraining controls)', async () => {
  mockGet.mockImplementation((url) => {
    if (url === '/feedback/labels') return Promise.resolve({ data: { labels: [], pagination: { page: 1, limit: 50, total: 0, total_pages: 0 } } });
    if (url === '/feedback/retraining/readiness') return Promise.resolve({ data: { ready: false, verified_fraud: 3, verified_legitimate: 9, minimum_per_class: 20, missing: ['17 more fraud labels'], bias_note: 'Labels come from reviewed cases only.' } });
    return Promise.resolve({ data: { datasets: [], runs: [], labels: [] } });
  });
  const { container } = render(<MemoryRouter><FeedbackPage /></MemoryRouter>);
  await waitFor(() => expect(mockGet).toHaveBeenCalled());
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  await check(container);
});
