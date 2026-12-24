import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { NotificationProvider, useNotifications } from './NotificationContext';
import { emitApiNotice } from '../utils/apiError';

let n;
function Probe() { n = useNotifications(); return null; }
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());
const setup = () => render(<NotificationProvider><Probe /></NotificationProvider>);

test('errors use role=alert, others role=status, and both can be dismissed', () => {
  setup();
  act(() => { n.error('Boom'); n.success('Saved'); });
  expect(screen.getByRole('alert')).toHaveTextContent('Boom');
  expect(screen.getByRole('status')).toHaveTextContent('Saved');
  fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss notification' })[0]);
  expect(screen.queryByText('Boom')).toBeNull();
});

test('identical messages inside the dedupe window collapse into one', () => {
  setup();
  act(() => { for (let i = 0; i < 6; i += 1) n.error('Service unavailable'); });
  expect(screen.getAllByText('Service unavailable')).toHaveLength(1);
});

test('toasts expire on their own', () => {
  setup();
  act(() => { n.success('Saved'); });
  expect(screen.getByText('Saved')).toBeInTheDocument();
  act(() => { jest.advanceTimersByTime(4500); });
  expect(screen.queryByText('Saved')).toBeNull();
});

test('notices from the axios interceptor show up as toasts', () => {
  setup();
  act(() => { emitApiNotice({ kind: 'warning', message: 'Too many requests. Try again in 5s.' }); });
  expect(screen.getByRole('status')).toHaveTextContent('Too many requests');
});

test('an action button runs and dismisses the toast', () => {
  setup();
  const onClick = jest.fn();
  act(() => { n.notify({ kind: 'info', message: 'Updated', action: { label: 'Reload', onClick } }); });
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(onClick).toHaveBeenCalled();
  expect(screen.queryByText('Updated')).toBeNull();
});

test('the hook is a harmless no-op outside a provider', () => {
  let x; function P() { x = useNotifications(); return null; }
  render(<P />);
  expect(() => x.error('nothing')).not.toThrow();
});
