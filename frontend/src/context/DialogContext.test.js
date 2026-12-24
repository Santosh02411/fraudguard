import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { DialogProvider, useDialogs } from './DialogContext';

let dialogs;
function Probe() { dialogs = useDialogs(); return <button>outside</button>; }
const setup = () => render(<DialogProvider><Probe /></DialogProvider>);

test('confirm resolves true on confirm and false on cancel', async () => {
  setup();
  let p; act(() => { p = dialogs.confirm({ title: 'Delete it?', body: 'Gone forever', confirmLabel: 'Delete', danger: true }); });
  const dlg = screen.getByRole('dialog', { name: 'Delete it?' });
  expect(dlg).toHaveAttribute('aria-modal', 'true');
  expect(dlg).toHaveAccessibleDescription('Gone forever');
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await expect(p).resolves.toBe(true);
  expect(screen.queryByRole('dialog')).toBeNull();

  act(() => { p = dialogs.confirm({ title: 'Again?' }); });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await expect(p).resolves.toBe(false);
});

test('Escape cancels, and focus returns to where it was', async () => {
  setup();
  const outside = screen.getByRole('button', { name: 'outside' }); outside.focus();
  let p; act(() => { p = dialogs.confirm({ title: 'Sure?' }); });
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await expect(p).resolves.toBe(false);
  await waitFor(() => expect(outside).toHaveFocus());
});

test('a destructive confirm does not auto-focus the destructive button', () => {
  setup();
  act(() => { dialogs.confirm({ title: 'Remove?', danger: true, confirmLabel: 'Remove' }); });
  expect(screen.getByRole('button', { name: 'Remove' })).not.toHaveFocus();
});

test('Tab is trapped inside the dialog', () => {
  setup();
  act(() => { dialogs.confirm({ title: 'Trap' }); });
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  const ok = screen.getByRole('button', { name: 'Confirm' });
  ok.focus(); fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });
  expect(cancel).toHaveFocus();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab', shiftKey: true });
  expect(ok).toHaveFocus();
});

test('prompt enforces the minimum length, trims, and returns null on cancel', async () => {
  setup();
  let p; act(() => { p = dialogs.prompt({ title: 'Reason', minLength: 5, confirmLabel: 'Go' }); });
  const submit = screen.getByRole('button', { name: 'Go' });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  ab ' } });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  long enough  ' } });
  expect(submit).toBeEnabled();
  fireEvent.click(submit);
  await expect(p).resolves.toBe('long enough');

  act(() => { p = dialogs.prompt({ title: 'Reason 2', minLength: 5 }); });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await expect(p).resolves.toBeNull();
});

test('without a provider it falls back to the browser dialogs', async () => {
  let d; function P() { d = useDialogs(); return null; }
  render(<P />);
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  jest.spyOn(window, 'prompt').mockReturnValue('  because  ');
  await expect(d.confirm({ title: 'x' })).resolves.toBe(true);
  await expect(d.prompt({ title: 'y', minLength: 5 })).resolves.toBe('because');
  window.prompt.mockReturnValue('no');
  await expect(d.prompt({ title: 'y', minLength: 5 })).resolves.toBeNull();
  window.confirm.mockRestore(); window.prompt.mockRestore();
});
