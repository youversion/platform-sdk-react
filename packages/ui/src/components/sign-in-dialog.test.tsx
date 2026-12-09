import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ShadowRootHost } from '@/lib/shadow-root-host';
import { requireShadowRoot } from '@/test/dom-stubs';
import { SignInDialog } from './sign-in-dialog';

it('labels the sign-in prompt and routes each choice to its own callback', () => {
  const onConfirm = vi.fn();
  const onDecline = vi.fn();
  render(
    <SignInDialog
      open
      onOpenChange={vi.fn()}
      appName="Acme Bible"
      promptMessage="Keep your reading history connected."
      onConfirm={onConfirm}
      onDecline={onDecline}
    />,
  );

  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveAccessibleName('INTRODUCING');
  expect(dialog).toHaveAccessibleDescription(/wants to connect to your YouVersion Bible App/);
  expect(screen.getByText(/Keep your reading history connected\./)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Yes Please' }));
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(onDecline).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'No Thanks' }));
  expect(onDecline).toHaveBeenCalledOnce();
  expect(onConfirm).toHaveBeenCalledOnce();
});

it('preserves composed wheel and touch events for a sign-in prompt in a shadow root', async () => {
  const { container } = render(
    <ShadowRootHost portalStrategy="local-inline">
      <SignInDialog
        appName="Reader"
        open
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
        onDecline={vi.fn()}
      />
    </ShadowRootHost>,
  );
  const root = await waitFor(() => requireShadowRoot(container));
  const content = await waitFor(() => {
    const paragraph = root.querySelector('[role="dialog"] p');
    if (!paragraph) throw new Error('Sign-in prompt did not open');
    return paragraph;
  });
  const wheel = vi.fn();
  const touch = vi.fn();
  container.addEventListener('wheel', wheel);
  container.addEventListener('touchmove', touch);
  content.dispatchEvent(
    new WheelEvent('wheel', { bubbles: true, composed: true, cancelable: true, deltaY: 120 }),
  );
  content.dispatchEvent(
    Object.assign(new Event('touchmove', { bubbles: true, composed: true, cancelable: true }), {
      touches: [{ clientX: 10, clientY: 20 }],
      changedTouches: [{ clientX: 10, clientY: 20 }],
    }),
  );
  expect(wheel).toHaveBeenCalledOnce();
  expect(touch).toHaveBeenCalledOnce();
});
