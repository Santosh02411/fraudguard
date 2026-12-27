import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import HistoryAndChallenger from './HistoryAndChallenger';
expect.extend(toHaveNoViolations);

const mockGet = jest.fn();
jest.mock('../../context/AuthContext', () => ({ api: { get: (...a) => mockGet(...a) } }));

const row = (id, o = {}) => ({ id, created_at: `2026-11-0${id}T04:00:00Z`, model_version: 'v1', prediction_volume: 100, reviewed: 30, confirmed_fraud: 20, false_positives: 10, unreviewed: 4, labels_sufficient: true, precision: 0.66, recall_estimate: 0.5, brier: 0.12, ...o });
const hist = (rows) => ({ history: rows, interpretation: 'Each point is what the labels known AT THAT RUN showed.' });
function route(h, c) {
  mockGet.mockImplementation((url) => (url === '/model-monitoring/performance-history' ? Promise.resolve({ data: h }) : url === '/model-monitoring/comparison' ? Promise.resolve({ data: c }) : Promise.reject(new Error(url))));
}
beforeEach(() => jest.clearAllMocks());

test('runs with too few labels are gaps, not zeros, and say so', async () => {
  route(hist([row(1, { labels_sufficient: false, precision: null, recall_estimate: null, reviewed: 3 }), row(2), row(3)]), { status: 'no_challenger', detail: 'No challenger is shadow-scoring.', note: 'x' });
  const { container } = render(<HistoryAndChallenger />);
  await screen.findByTestId('history-precision');
  expect(screen.getByTestId('history-precision').querySelectorAll('circle')).toHaveLength(2);
  expect(screen.getByText('too few labels')).toBeInTheDocument();
  expect(screen.getByText(/AT THAT RUN/)).toBeInTheDocument();
  expect(await axe(container, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })).toHaveNoViolations();
});

test('empty history explains how rows appear; no challenger is stated plainly', async () => {
  route(hist([]), { status: 'no_challenger', detail: 'No challenger is shadow-scoring.', note: null });
  render(<HistoryAndChallenger />);
  expect(await screen.findByTestId('history-empty')).toBeInTheDocument();
  expect(within(screen.getByTestId('challenger')).getByText(/No challenger is shadow-scoring/)).toBeInTheDocument();
});

test('challenger with insufficient evidence shows status, caveats, and the agreement-is-not-accuracy note', async () => {
  route(hist([row(1)]), { status: 'insufficient', incumbent: 'v1', challenger: 'v2', shadow_status: { n_compared: 12, risk_level_agreement_rate: 0.9 },
    evaluation: { detail: 'needs 30 verdicts', caveats: ['Reviewed alerts are biased toward the incumbent.'] }, note: 'Agreement between two models says they behave alike.' });
  render(<HistoryAndChallenger />);
  const c = await screen.findByTestId('challenger');
  expect(c).toHaveTextContent('challenger v2');
  expect(c).toHaveTextContent('status: insufficient');
  expect(c).toHaveTextContent('12 live transactions shadow-scored');
  expect(c).toHaveTextContent(/biased toward the incumbent/);
  expect(c).toHaveTextContent(/Agreement between two models/);
});

test('filters are sent to the API', async () => {
  route(hist([row(1)]), { status: 'no_challenger', detail: 'd' });
  render(<HistoryAndChallenger />);
  await screen.findByTestId('history-precision');
  fireEvent.change(screen.getByLabelText('Metric window'), { target: { value: '7d' } });
  await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/model-monitoring/performance-history', { params: { window: '7d' } }));
});
