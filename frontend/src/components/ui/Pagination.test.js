import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import Pagination from './Pagination';

const meta = (o) => ({ page: 2, limit: 20, total: 45, total_pages: 3, ...o });

test('shows the visible range and total, using the backend\'s metadata', () => {
  render(<Pagination pagination={meta()} onPageChange={() => {}} label="alerts" />);
  expect(screen.getByText('Showing 21–40 of 45 alerts')).toBeInTheDocument();
  expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
});
test('the last page is clipped to the total', () => {
  render(<Pagination pagination={meta({ page: 3 })} onPageChange={() => {}} />);
  expect(screen.getByText('Showing 41–45 of 45 results')).toBeInTheDocument();
});
test('previous/next call back with the right page and disable at the ends', () => {
  const go = jest.fn();
  const { rerender } = render(<Pagination pagination={meta()} onPageChange={go} />);
  fireEvent.click(screen.getByRole('button', { name: 'Next page' })); expect(go).toHaveBeenLastCalledWith(3);
  fireEvent.click(screen.getByRole('button', { name: 'Previous page' })); expect(go).toHaveBeenLastCalledWith(1);
  rerender(<Pagination pagination={meta({ page: 1 })} onPageChange={go} />);
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  rerender(<Pagination pagination={meta({ page: 3 })} onPageChange={go} />);
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
});
test('busy disables both buttons; empty or missing metadata renders nothing', () => {
  const { container, rerender } = render(<Pagination pagination={meta()} onPageChange={() => {}} busy />);
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  rerender(<Pagination pagination={meta({ total: 0, total_pages: 0 })} onPageChange={() => {}} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<Pagination onPageChange={() => {}} />);
  expect(container).toBeEmptyDOMElement();
});

test('a single page is hidden unless alwaysShow is set', () => {
  const one = { page: 1, limit: 20, total: 5, total_pages: 1 };
  const { container, rerender } = render(<Pagination pagination={one} onPageChange={() => {}} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<Pagination pagination={one} onPageChange={() => {}} alwaysShow />);
  expect(screen.getByText('Showing 1–5 of 5 results')).toBeInTheDocument();
});
