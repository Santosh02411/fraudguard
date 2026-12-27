import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TransactionsPage from './TransactionsPage';

const mockGet = jest.fn();
let mockRole = 'admin';
jest.mock('../context/AuthContext', () => ({ api: { get: (...a) => mockGet(...a) }, useAuth: () => ({ user: { id: 1, role: mockRole } }) }));
const txns = [1, 2].map((id) => ({ id, merchant: `Shop${id}`, category: 'food', amount: 10 * id, risk_level: 'low', created_at: '2026-11-01T10:00:00Z' }));
beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockImplementation((u) => {
    if (u === '/transactions') return Promise.resolve({ data: { transactions: txns, pagination: { page: 1, limit: 20, total: 2, totalPages: 1 } } });
    if (u === '/workspace/transactions/links') return Promise.resolve({ data: { links: { 1: { alert: { id: 9, resolved: false }, case_ids: [4] }, 2: { alert: null, case_ids: [] } } } });
    return Promise.reject(new Error(u));
  });
});
const open = () => render(<MemoryRouter><TransactionsPage /></MemoryRouter>);

test('investigators see alert and case chips and an analyse link', async () => {
  mockRole = 'admin'; open();
  expect(await screen.findByRole('link', { name: 'Case #4' })).toHaveAttribute('href', '/cases/4');
  expect(screen.getByRole('link', { name: /Alert #9/ })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Analyse transaction 2' })).toHaveAttribute('href', '/transactions/2/intelligence');
  expect(mockGet).toHaveBeenCalledWith('/workspace/transactions/links', { params: { ids: '1,2' } });
});

test('compare needs two selected transactions', async () => {
  mockRole = 'admin'; open();
  fireEvent.click(await screen.findByLabelText('Select transaction 1 to compare'));
  expect(screen.getByRole('button', { name: /pick one more/i })).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select transaction 2 to compare'));
  expect(screen.getByRole('button', { name: /^compare$/i })).toBeEnabled();
});

test('regular users get the plain table and no workspace calls', async () => {
  mockRole = 'user'; open();
  await screen.findByText('Shop1');
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/Analyse/)).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
});
