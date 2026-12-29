import { expect, waitFor, within } from 'storybook/test';

declare module 'vitest/internal/browser' {
  interface BrowserCommands {
    setMouseButton(state: 'down' | 'up'): Promise<void>;
    setReducedMotion(preference: 'reduce' | 'no-preference' | null): Promise<void>;
  }
}

export async function checkMotionPreferences(
  check: (reduced: boolean) => Promise<void>,
): Promise<void> {
  const browser = __YV_STORYBOOK_VITEST__ ? await import('vitest/browser') : undefined;
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (browser?.server.provider !== 'playwright') return check(reducedMotion());
  try {
    for (const reduced of [false, true]) {
      await browser.commands.setReducedMotion(reduced ? 'reduce' : 'no-preference');
      await waitFor(() => expect(reducedMotion()).toBe(reduced));
      await check(reduced);
    }
  } finally {
    await browser.commands.setReducedMotion(null);
  }
}

export async function checkSwatchHover(row: HTMLElement): Promise<void> {
  if (!__YV_STORYBOOK_VITEST__ || !matchMedia('(hover: hover)').matches) return;
  const { userEvent } = await import('vitest/browser');
  const buttons = within(row).getAllByRole('button');
  const settle = (button: HTMLElement) =>
    Promise.all(button.getAnimations().map((animation) => animation.finished));
  await checkMotionPreferences(async (reduced) => {
    for (const button of [buttons[0]!, buttons[buttons.length - 1]!]) {
      if (row.scrollWidth > row.clientWidth) {
        button.scrollIntoView({ inline: 'center', block: 'nearest' });
      }
      const width = button.getBoundingClientRect().width;
      await userEvent.hover(button);
      await expect(button.matches(':hover')).toBe(true);
      await settle(button);
      const hovered = button.getBoundingClientRect();
      await expect(hovered.width).toBeCloseTo(reduced ? width : width * 1.1, 1);
      await expectButtonEdgesHitTestable(button, hovered);
      await userEvent.unhover(button);
      await settle(button);
    }
  });
}

// A clipped button still has a full layout box. Check just inside each edge.
export async function expectButtonEdgesHitTestable(
  button: HTMLElement,
  bounds: DOMRect,
): Promise<void> {
  const root = button.getRootNode();
  if (!(root instanceof Document || root instanceof ShadowRoot)) throw new Error('Missing root');
  const x = bounds.left + bounds.width / 2;
  const y = bounds.top + bounds.height / 2;
  for (const hit of [
    root.elementFromPoint(bounds.left + 1, y),
    root.elementFromPoint(bounds.right - 1, y),
    root.elementFromPoint(x, bounds.top + 1),
    root.elementFromPoint(x, bounds.bottom - 1),
  ]) {
    await expect(button.contains(hit)).toBe(true);
  }
}
