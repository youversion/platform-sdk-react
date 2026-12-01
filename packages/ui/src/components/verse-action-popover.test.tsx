import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { ShadowRootHost } from '@/lib/shadow-root-host';
import { InterfaceDirectionProvider } from '@/lib/direction';
import { requireShadowRoot } from '@/test/dom-stubs';
import { fillFor } from '@/test/highlights-test-utils';
import i18n from '@/i18n';
import {
  VerseActionPopover,
  HIGHLIGHT_COLORS,
  computeScrollFade,
  type HighlightColor,
} from './verse-action-popover';

/** Palette swatches name their color; non-palette ones keep the generic label. */
const APPLY_LABEL = /^(Add \w+|Apply) highlight$/;
const REMOVE_LABEL = /^(Remove \w+|Clear) highlight$/;

function createDefaultProps() {
  return {
    open: true,
    onOpenChange: vi.fn(),
    activeHighlights: new Set<string>(),
    selectedVerses: [],
    highlightedVerses: {},
    anchorElement: null,
    onHighlight: vi.fn(),
    onClearHighlight: vi.fn(),
    onCopy: vi.fn(),
    onShare: vi.fn(),
  };
}

function FocusRestorationScenario({
  anchorElement,
  mountWhenOpen = false,
}: {
  anchorElement?: HTMLElement;
  mountWhenOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Prior control
      </button>
      {(!mountWhenOpen || open) && (
        <VerseActionPopover
          {...createDefaultProps()}
          anchorElement={anchorElement}
          open={open}
          onOpenChange={setOpen}
          onCopy={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ControlledCloseScenario() {
  const [open, setOpen] = useState(false);
  const [closeRequests, setCloseRequests] = useState(0);
  const rejectNextCloseRef = useRef(false);
  const deferNextCloseRef = useRef(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Prior control
      </button>
      <button type="button" onPointerDown={() => (rejectNextCloseRef.current = true)}>
        Reject outside close
      </button>
      <button type="button" onPointerDown={() => (deferNextCloseRef.current = true)}>
        Delay outside close
      </button>
      <output data-testid="close-requests">{closeRequests}</output>
      <VerseActionPopover
        {...createDefaultProps()}
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setCloseRequests((count) => count + 1);
          if (!nextOpen && rejectNextCloseRef.current) {
            rejectNextCloseRef.current = false;
            return;
          }
          if (!nextOpen && deferNextCloseRef.current) {
            deferNextCloseRef.current = false;
            setTimeout(() => setOpen(false), 25);
            return;
          }
          setOpen(nextOpen);
        }}
        onCopy={() => setOpen(false)}
      />
    </>
  );
}

describe('VerseActionPopover', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('AC1b: Initial focus on open', () => {
    // The bar opens from a mouse/tap on non-focusable verse text. If Radix
    // autofocused the first swatch, Chromium would treat that programmatic focus
    // as keyboard-like and paint a stray `:focus-visible` ring on the swatch. We
    // redirect initial focus to the (non-tabbable) content element instead, so
    // the ring only appears once the user actually Tabs to a swatch.
    it('moves initial focus to the popover content, not the first swatch', async () => {
      render(<VerseActionPopover {...createDefaultProps()} />);

      const dialog = screen.getByRole('dialog');
      const firstSwatch = screen
        .getAllByRole('button')
        .find((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''))!;

      await waitFor(() => {
        expect(document.activeElement).toBe(dialog);
      });
      expect(document.activeElement).not.toBe(firstSwatch);
    });
  });

  describe('AC2: Apply highlight', () => {
    it('should call onHighlight when color circle clicked', () => {
      const onHighlight = vi.fn();
      render(<VerseActionPopover {...createDefaultProps()} onHighlight={onHighlight} />);

      const firstColorButton = screen
        .getAllByRole('button')
        .find((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''))!;

      fireEvent.click(firstColorButton);
      expect(onHighlight).toHaveBeenCalledWith(HIGHLIGHT_COLORS[0]);
    });
  });

  describe('AC3: Copy action', () => {
    it('should call onCopy when copy button clicked', () => {
      const onCopy = vi.fn();
      render(<VerseActionPopover {...createDefaultProps()} onCopy={onCopy} />);

      const copyButton = screen.getByText('Copy');
      fireEvent.click(copyButton);
      expect(onCopy).toHaveBeenCalled();
    });
  });

  describe('AC4: Share action', () => {
    it('should call onShare when share button clicked', () => {
      const onShare = vi.fn();
      render(<VerseActionPopover {...createDefaultProps()} onShare={onShare} />);

      const shareButton = screen.getByText('Share');
      fireEvent.click(shareButton);
      expect(onShare).toHaveBeenCalled();
    });
  });

  describe('AC5: Single highlighted verse', () => {
    it('should show 6 circles: 1 remove + 5 apply (only inactive colors)', () => {
      const activeHighlights = new Set<HighlightColor>([HIGHLIGHT_COLORS[0]]);
      const selectedVerses = [1];
      const highlightedVerses = { 1: HIGHLIGHT_COLORS[0] };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
        />,
      );

      const removeButtons = screen
        .getAllByRole('button')
        .filter((btn) => REMOVE_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      const applyButtons = screen
        .getAllByRole('button')
        .filter((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      expect(removeButtons).toHaveLength(1);
      expect(applyButtons).toHaveLength(5);
    });
  });

  describe('AC5a: Ordering of circles', () => {
    it('should show X circles leftmost, then apply circles for only inactive colors', () => {
      const activeHighlights = new Set<HighlightColor>([HIGHLIGHT_COLORS[0], HIGHLIGHT_COLORS[2]]);
      const selectedVerses = [1, 2];
      const highlightedVerses = { 1: HIGHLIGHT_COLORS[0], 2: HIGHLIGHT_COLORS[2] };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
        />,
      );

      const colorGroup = screen.getByRole('group', { name: 'Highlight colors' });
      const buttons = Array.from(colorGroup.querySelectorAll('button'));

      // First 2 should be clear (yellow, blue), then 3 apply (green, orange, pink - the inactive ones)
      expect(buttons[0]?.getAttribute('aria-label')).toMatch(REMOVE_LABEL);
      expect(buttons[1]?.getAttribute('aria-label')).toMatch(REMOVE_LABEL);
      expect(buttons[2]?.getAttribute('aria-label')).toMatch(APPLY_LABEL);
      expect(buttons[3]?.getAttribute('aria-label')).toMatch(APPLY_LABEL);
      expect(buttons[4]?.getAttribute('aria-label')).toMatch(APPLY_LABEL);
    });
  });

  describe('AC6: Mixed selection (highlighted + unhighlighted)', () => {
    it('should show all 6 apply colors when there are unhighlighted verses', () => {
      const activeHighlights = new Set<HighlightColor>([HIGHLIGHT_COLORS[0]]);
      const selectedVerses = [1, 2];
      const highlightedVerses = { 1: HIGHLIGHT_COLORS[0] }; // verse 2 is unhighlighted

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
        />,
      );

      const removeButtons = screen
        .getAllByRole('button')
        .filter((btn) => REMOVE_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      const applyButtons = screen
        .getAllByRole('button')
        .filter((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      // 1 yellow remove + all 6 apply (because verse 2 is unhighlighted)
      expect(removeButtons).toHaveLength(1);
      expect(applyButtons).toHaveLength(6);
    });
  });

  describe('AC7: Multiple different highlights', () => {
    it('should show all 6 apply colors when multiple colors are active', () => {
      const activeHighlights = new Set<HighlightColor>([HIGHLIGHT_COLORS[0], HIGHLIGHT_COLORS[1]]);
      const selectedVerses = [1, 2];
      const highlightedVerses = { 1: HIGHLIGHT_COLORS[0], 2: HIGHLIGHT_COLORS[1] };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
        />,
      );

      const removeButtons = screen
        .getAllByRole('button')
        .filter((btn) => REMOVE_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      const applyButtons = screen
        .getAllByRole('button')
        .filter((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      // 2 remove + all 6 apply (because multiple colors)
      expect(removeButtons).toHaveLength(2);
      expect(applyButtons).toHaveLength(6);
    });

    it('should call onClearHighlight with color when clear swatch clicked', () => {
      const onClearHighlight = vi.fn();
      const activeHighlights = new Set<HighlightColor>([HIGHLIGHT_COLORS[0]]);
      const selectedVerses = [1];
      const highlightedVerses = { 1: HIGHLIGHT_COLORS[0] };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
          onClearHighlight={onClearHighlight}
        />,
      );

      const removeButton = screen.getByRole('button', { name: REMOVE_LABEL });
      fireEvent.click(removeButton);
      expect(onClearHighlight).toHaveBeenCalledWith(HIGHLIGHT_COLORS[0]);
    });

    it('should call onClearHighlight with correct color for each button clicked', () => {
      const onClearHighlight = vi.fn();
      const activeHighlights = new Set<HighlightColor>([HIGHLIGHT_COLORS[0], HIGHLIGHT_COLORS[1]]);
      const selectedVerses = [1, 2];
      const highlightedVerses = { 1: HIGHLIGHT_COLORS[0], 2: HIGHLIGHT_COLORS[1] };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
          onClearHighlight={onClearHighlight}
        />,
      );

      const removeButtons = screen
        .getAllByRole('button')
        .filter((btn) => REMOVE_LABEL.test(btn.getAttribute('aria-label') ?? ''));
      expect(removeButtons).toHaveLength(2);

      const firstBtn = removeButtons[0];
      const secondBtn = removeButtons[1];
      if (!firstBtn || !secondBtn) throw new Error('Expected 2 remove buttons');

      fireEvent.click(firstBtn);
      expect(onClearHighlight).toHaveBeenCalledWith(HIGHLIGHT_COLORS[0]);

      fireEvent.click(secondBtn);
      expect(onClearHighlight).toHaveBeenCalledWith(HIGHLIGHT_COLORS[1]);
    });
  });

  const COLOR_NAMES = ['yellow', 'green', 'blue', 'orange', 'pink', 'purple'];

  function swatchLabels(): string[] {
    // Unnamed lookup: the group's own name is localized in the locale tests.
    const colorGroup = screen.getByRole('group');
    return Array.from(colorGroup.querySelectorAll('button')).map(
      (btn) => btn.getAttribute('aria-label') ?? '',
    );
  }

  function expectNoRawPlaceholders(labels: string[]) {
    for (const label of labels) expect(label).not.toMatch(/\{\{|\}\}/);
  }

  it('names every palette color on the add swatches', () => {
    render(<VerseActionPopover {...createDefaultProps()} selectedVerses={[1]} />);

    const labels = swatchLabels();
    expect(labels).toEqual(COLOR_NAMES.map((name) => `Add ${name} highlight`));
    expectNoRawPlaceholders(labels);
  });

  it('names every palette color on the remove swatches', () => {
    const highlightedVerses = Object.fromEntries(
      HIGHLIGHT_COLORS.map((color, index) => [index + 1, color]),
    );

    render(
      <VerseActionPopover
        {...createDefaultProps()}
        activeHighlights={new Set<string>(HIGHLIGHT_COLORS)}
        selectedVerses={[1, 2, 3, 4, 5, 6]}
        highlightedVerses={highlightedVerses}
      />,
    );

    const labels = swatchLabels();
    expect(labels).toEqual(COLOR_NAMES.map((name) => `Remove ${name} highlight`));
    expectNoRawPlaceholders(labels);
  });

  it('names a saved palette color stored with uppercase hex and a leading #', () => {
    render(
      <VerseActionPopover
        {...createDefaultProps()}
        activeHighlights={new Set(['#FFEC5B'])}
        selectedVerses={[1]}
        highlightedVerses={{ 1: '#FFEC5B' }}
      />,
    );

    expect(swatchLabels()[0]).toBe('Remove yellow highlight');
  });

  it('keeps the generic clear label for a saved non-palette color', () => {
    render(
      <VerseActionPopover
        {...createDefaultProps()}
        activeHighlights={new Set(['fffe00'])}
        selectedVerses={[1]}
        highlightedVerses={{ 1: 'fffe00' }}
      />,
    );

    const labels = swatchLabels();
    expect(labels[0]).toBe('Clear highlight');
    expect(labels.slice(1)).toEqual(COLOR_NAMES.map((name) => `Add ${name} highlight`));
    expectNoRawPlaceholders(labels);
  });

  it('uses the active locale for the template and the color name', async () => {
    try {
      await act(() => i18n.changeLanguage('es'));
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={new Set<string>([HIGHLIGHT_COLORS[0]])}
          selectedVerses={[1, 2]}
          highlightedVerses={{ 1: HIGHLIGHT_COLORS[0] }}
        />,
      );

      const labels = swatchLabels();
      expect(labels[0]).toBe('Quitar resaltado amarillo');
      expect(labels[1]).toBe('Agregar resaltado amarillo');
      expectNoRawPlaceholders(labels);
    } finally {
      await act(() => i18n.changeLanguage('en'));
    }
  });

  it('keeps the localized generic labels when the locale has no color names', async () => {
    const previousDe: unknown = i18n.getResourceBundle('de', 'translation');
    try {
      i18n.addResourceBundle(
        'de',
        'translation',
        {
          applyHighlightAriaLabel: 'Hervorhebung anwenden',
          clearHighlightAriaLabel: 'Hervorhebung entfernen',
        },
        false,
        true,
      );
      await act(() => i18n.changeLanguage('de'));
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={new Set<string>([HIGHLIGHT_COLORS[0]])}
          selectedVerses={[1, 2]}
          highlightedVerses={{ 1: HIGHLIGHT_COLORS[0] }}
        />,
      );

      const labels = swatchLabels();
      expect(labels[0]).toBe('Hervorhebung entfernen');
      expect(labels.slice(1)).toEqual(Array(6).fill('Hervorhebung anwenden'));
    } finally {
      i18n.addResourceBundle('de', 'translation', previousDe, false, true);
      await act(() => i18n.changeLanguage('en'));
    }
  });

  describe('Accessibility', () => {
    it('should have proper ARIA labels for all buttons', () => {
      const activeHighlights = new Set<HighlightColor>([HIGHLIGHT_COLORS[0]]);
      const selectedVerses = [1];
      const highlightedVerses = { 1: HIGHLIGHT_COLORS[0] };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
        />,
      );

      const colorButtons = screen.getAllByRole('button').filter((btn) => {
        const label = btn.getAttribute('aria-label');
        return label?.includes('highlight');
      });
      colorButtons.forEach((btn) => {
        const label = btn.getAttribute('aria-label');
        expect(label).toMatch(/^(Add|Remove) (yellow|green|blue|orange|pink|purple) highlight$/);
      });

      expect(screen.getByText('Copy')).toBeTruthy();
      expect(screen.getByText('Share')).toBeTruthy();
    });

    it('should have dialog role with aria-label', () => {
      render(<VerseActionPopover {...createDefaultProps()} />);

      const dialog = screen.getByRole('dialog');
      expect(dialog).toBeTruthy();
      expect(dialog.getAttribute('aria-label')).toBe('Verse actions');
    });

    it('should have semantic color group', () => {
      render(<VerseActionPopover {...createDefaultProps()} />);

      const colorGroup = screen.getByRole('group', { name: 'Highlight colors' });
      expect(colorGroup).toBeTruthy();
    });
  });

  describe('Edge cases', () => {
    it('shows a remove swatch for a valid non-palette color at exact hex', () => {
      const custom = 'aabbcc';
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={new Set([custom])}
          selectedVerses={[1]}
          highlightedVerses={{ 1: custom }}
        />,
      );

      const removeButtons = clearButtons();
      expect(removeButtons).toHaveLength(1);
      expect(removeButtons[0]!.style.backgroundColor).toBe(fillFor(custom, 'card'));
    });

    it('shows leftover fffe00 as a remove swatch, not an apply swatch', () => {
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={new Set(['fffe00'])}
          selectedVerses={[1]}
          highlightedVerses={{ 1: 'fffe00' }}
        />,
      );

      expect(clearButtons()).toHaveLength(1);
      expect(clearButtons()[0]!.style.backgroundColor).toBe(fillFor('fffe00', 'card'));
      expect(applyButtons().map((btn) => btn.style.backgroundColor)).not.toContain(
        fillFor('fffe00', 'card'),
      );
      expect(applyButtons()).toHaveLength(6);
    });

    it('should handle all 6 colors highlighted', () => {
      const activeHighlights = new Set<HighlightColor>(HIGHLIGHT_COLORS);
      const selectedVerses = [1, 2, 3, 4, 5, 6];
      const highlightedVerses = {
        1: HIGHLIGHT_COLORS[0],
        2: HIGHLIGHT_COLORS[1],
        3: HIGHLIGHT_COLORS[2],
        4: HIGHLIGHT_COLORS[3],
        5: HIGHLIGHT_COLORS[4],
        6: HIGHLIGHT_COLORS[5],
      };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
        />,
      );

      const removeButtons = screen
        .getAllByRole('button')
        .filter((btn) => REMOVE_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      const applyButtons = screen
        .getAllByRole('button')
        .filter((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      // 6 remove + 0 apply (all colors already active)
      expect(removeButtons).toHaveLength(6);
      expect(applyButtons).toHaveLength(0);
    });

    it('should show 3 verses with different highlights: Y(x), B(x), G(x), Y, G, B, O, P', () => {
      const activeHighlights = new Set<HighlightColor>([
        HIGHLIGHT_COLORS[0], // yellow
        HIGHLIGHT_COLORS[2], // blue
        HIGHLIGHT_COLORS[1], // green
      ]);
      const selectedVerses = [1, 2, 3];
      const highlightedVerses = {
        1: HIGHLIGHT_COLORS[0], // yellow
        2: HIGHLIGHT_COLORS[2], // blue
        3: HIGHLIGHT_COLORS[1], // green
      };

      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={activeHighlights}
          selectedVerses={selectedVerses}
          highlightedVerses={highlightedVerses}
        />,
      );

      const removeButtons = screen
        .getAllByRole('button')
        .filter((btn) => REMOVE_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      const applyButtons = screen
        .getAllByRole('button')
        .filter((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''));

      // 3 remove + all 6 apply
      expect(removeButtons).toHaveLength(3);
      expect(applyButtons).toHaveLength(6);
    });
  });

  function applyButtons() {
    return screen
      .getAllByRole('button')
      .filter((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''));
  }

  function clearButtons() {
    return screen
      .getAllByRole('button')
      .filter((btn) => REMOVE_LABEL.test(btn.getAttribute('aria-label') ?? ''));
  }

  describe('Active swatch checkmark', () => {
    // The checkmark path (Swift #179) starts at these coords — asserts we render
    // the check, not the old X.
    const CHECK_PATH_PREFIX = 'M19.6627';

    it('renders a checkmark (not an X) on the active/remove swatch', () => {
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={new Set<HighlightColor>([HIGHLIGHT_COLORS[0]])}
          selectedVerses={[1]}
          highlightedVerses={{ 1: HIGHLIGHT_COLORS[0] }}
        />,
      );

      const removeButton = screen.getByRole('button', { name: REMOVE_LABEL });
      const path = removeButton.querySelector('svg path');
      expect(path?.getAttribute('d')).toContain(CHECK_PATH_PREFIX);
    });

    it('apply swatches render no icon', () => {
      render(<VerseActionPopover {...createDefaultProps()} />);
      applyButtons().forEach((btn) => {
        expect(btn.querySelector('svg')).toBeNull();
      });
    });
  });

  describe('Swatch fill preview (theme-aware)', () => {
    // First apply swatch is `ffec5b`. Light is identity; dark mixes against the card.
    function firstApplySwatch() {
      return applyButtons()[0]!;
    }

    it('paints drawer dots with the unmixed stored hex in light mode', () => {
      render(<VerseActionPopover {...createDefaultProps()} theme="light" />);
      expect(firstApplySwatch().style.backgroundColor).toBe(fillFor(HIGHLIGHT_COLORS[0], 'card'));
    });

    it('paints drawer dots with the dark mix against the card surface', () => {
      render(<VerseActionPopover {...createDefaultProps()} theme="dark" />);
      expect(firstApplySwatch().style.backgroundColor).toBe(fillFor(HIGHLIGHT_COLORS[0], 'card'));
      expect(firstApplySwatch().style.backgroundColor).toContain('var(--yv-card)');
    });

    it('uses a dark inner stroke in light mode and a light one in dark mode', () => {
      const { unmount } = render(<VerseActionPopover {...createDefaultProps()} theme="light" />);
      expect(firstApplySwatch().style.border).toContain('rgba(18, 18, 18, 0.2)');
      unmount();

      render(<VerseActionPopover {...createDefaultProps()} theme="dark" />);
      expect(firstApplySwatch().style.border).toContain('rgba(255, 255, 255, 0.2)');
    });

    it('keeps the active-swatch checkmark legible on the dimmed dark-mode fill', () => {
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          theme="dark"
          activeHighlights={new Set<HighlightColor>([HIGHLIGHT_COLORS[0]])}
          selectedVerses={[1]}
          highlightedVerses={{ 1: HIGHLIGHT_COLORS[0] }}
        />,
      );
      const check = screen.getByRole('button', { name: REMOVE_LABEL }).querySelector('svg');
      expect(check?.getAttribute('class')).toContain('yv:text-white');
    });

    it('keeps the light-mode checkmark in the Text/Everdark color', () => {
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          theme="light"
          activeHighlights={new Set<HighlightColor>([HIGHLIGHT_COLORS[0]])}
          selectedVerses={[1]}
          highlightedVerses={{ 1: HIGHLIGHT_COLORS[0] }}
        />,
      );
      const check = screen.getByRole('button', { name: REMOVE_LABEL }).querySelector('svg');
      expect(check?.getAttribute('class')).toContain('yv:text-(--yv-gray-50)');
    });

    it('uses a white checkmark on a dark remove swatch in light mode', () => {
      const custom = '000000';
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          theme="light"
          activeHighlights={new Set([custom])}
          selectedVerses={[1]}
          highlightedVerses={{ 1: custom }}
        />,
      );
      const check = screen.getByRole('button', { name: REMOVE_LABEL }).querySelector('svg');
      expect(check?.getAttribute('class')).toContain('yv:text-white');
    });
  });

  describe('Viewport width cap + scrollable swatch row', () => {
    // Mobile bug: several verses with different highlight colors accumulate many
    // swatches and grow the pill past the viewport, cutting content off with no
    // way to reach it. The pill is now capped to the viewport and the swatch row
    // scrolls horizontally inside it.
    it('caps the popover content to the min of the Radix available width and the live viewport', () => {
      render(<VerseActionPopover {...createDefaultProps()} />);
      const dialog = screen.getByRole('dialog');
      // The `min(..., calc(100vw-24px))` term is what keeps the cap honest when
      // the viewport shrinks under an open popover — Radix's own var goes stale
      // on a plain window resize.
      expect(dialog.className).toContain(
        'yv:max-w-[min(var(--radix-popover-content-available-width),calc(100vw-24px))]',
      );
    });

    it('makes the swatch row horizontally scrollable with a hidden scrollbar', () => {
      render(<VerseActionPopover {...createDefaultProps()} />);
      const swatchRow = screen.getByRole('group', { name: 'Highlight colors' });
      expect(swatchRow.className).toContain('yv:overflow-x-auto');
      expect(swatchRow.className).toContain('yv:scrollbar-hide');
      // `min-w-0` is what lets the flex child shrink so overflow-x engages
      // instead of the pill just growing wider.
      expect(swatchRow.className).toContain('yv:min-w-0');
    });

    it('keeps swatches from squishing when the row is capped', () => {
      render(<VerseActionPopover {...createDefaultProps()} />);
      const applyButton = screen
        .getAllByRole('button')
        .find((btn) => APPLY_LABEL.test(btn.getAttribute('aria-label') ?? ''))!;
      expect(applyButton.className).toContain('yv:shrink-0');
    });

    // Regression guard for the live-browser defect: the scroll listener must be
    // wired to the swatch row's actual mount. Radix's Portal/Presence commits
    // the Content DOM in a deferred pass, so an effect keyed on `open` runs
    // against a still-null ref and never re-runs — no listener, no fade. Keying
    // the effect on the state-held node (callback ref) fixes it. jsdom has no
    // layout, so we fake overflow metrics and drive a real scroll event: the
    // mask only appears if the handler is actually attached and firing. This
    // test is red against the pre-fix wiring (listener never attached).
    it('engages the edge-fade mask on scroll once the row overflows', () => {
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          activeHighlights={new Set<HighlightColor>(HIGHLIGHT_COLORS)}
          selectedVerses={[1, 2, 3, 4, 5]}
          highlightedVerses={{
            1: HIGHLIGHT_COLORS[0],
            2: HIGHLIGHT_COLORS[1],
            3: HIGHLIGHT_COLORS[2],
            4: HIGHLIGHT_COLORS[3],
            5: HIGHLIGHT_COLORS[4],
          }}
        />,
      );
      const swatchRow = screen.getByRole('group', { name: 'Highlight colors' });

      // No layout in jsdom → no mask at rest.
      expect(swatchRow.getAttribute('style') ?? '').not.toContain('linear-gradient');

      // Fake a row clipped on both physical edges, then fire a real scroll
      // event. Only an attached handler will measure it and apply the mask.
      const swatches = swatchRow.querySelectorAll('button');
      vi.spyOn(swatchRow, 'getBoundingClientRect').mockReturnValue(rect(100, 300));
      vi.spyOn(swatches[0]!, 'getBoundingClientRect').mockReturnValue(rect(80, 112));
      vi.spyOn(swatches[swatches.length - 1]!, 'getBoundingClientRect').mockReturnValue(
        rect(288, 320),
      );
      fireEvent.scroll(swatchRow);

      // Both edges have hidden content → a two-sided fade mask is applied.
      expect(swatchRow.getAttribute('style') ?? '').toContain('linear-gradient');
    });
  });

  describe('Highlights disabled (flag off)', () => {
    it('hides the color row and remove circles but keeps Copy / Share', () => {
      render(
        <VerseActionPopover
          {...createDefaultProps()}
          highlightsEnabled={false}
          activeHighlights={new Set<HighlightColor>([HIGHLIGHT_COLORS[0]])}
          selectedVerses={[1]}
          highlightedVerses={{ 1: HIGHLIGHT_COLORS[0] }}
        />,
      );

      // No color group, no apply circles, no remove circles.
      expect(screen.queryByRole('group', { name: 'Highlight colors' })).toBeNull();
      expect(applyButtons()).toHaveLength(0);
      expect(clearButtons()).toHaveLength(0);

      // Copy / Share remain.
      expect(screen.getByText('Copy')).toBeTruthy();
      expect(screen.getByText('Share')).toBeTruthy();
    });
  });
});

it('keeps isolated content in its shadow tree and preserves the document portal otherwise', async () => {
  const isolatedRender = render(
    <ShadowRootHost portalStrategy="local-inline">
      <VerseActionPopover {...createDefaultProps()} />
    </ShadowRootHost>,
  );
  const shadowRoot = requireShadowRoot(isolatedRender.container);

  const isolatedDialog = await waitFor(() => {
    const element = shadowRoot.querySelector<HTMLElement>('[role="dialog"]');
    if (!element) throw new Error('isolated verse action popover not rendered');
    return element;
  });
  expect(isolatedDialog.getRootNode()).toBe(shadowRoot);
  expect(shadowRoot.querySelector('[data-yv-shadow-inline-overlay]')).toContainElement(
    isolatedDialog,
  );
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  isolatedRender.unmount();

  const documentRender = render(<VerseActionPopover {...createDefaultProps()} />);
  const documentDialog = screen.getByRole('dialog');
  expect(documentDialog.getRootNode()).toBe(document);
  expect(document.body).toContainElement(documentDialog);
  expect(documentRender.container).not.toContainElement(documentDialog);
});

it('restores document focus after Escape and an action closes the popover', async () => {
  render(<FocusRestorationScenario />);
  const priorControl = screen.getByRole('button', { name: 'Prior control' });

  priorControl.focus();
  fireEvent.click(priorControl);
  let dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(document.activeElement).toBe(dialog));

  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(document.activeElement).toBe(priorControl);

  fireEvent.click(priorControl);
  dialog = await screen.findByRole('dialog');
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Copy' }));
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(document.activeElement).toBe(priorControl);
});

it.each([false, true])(
  'restores focus with an existing virtual anchor (mount only when open: %s)',
  async (mountWhenOpen) => {
    const anchorElement = document.createElement('span');
    document.body.append(anchorElement);
    const user = userEvent.setup();
    const view = render(
      <FocusRestorationScenario anchorElement={anchorElement} mountWhenOpen={mountWhenOpen} />,
    );
    try {
      const priorControl = screen.getByRole('button', { name: 'Prior control' });
      await user.click(priorControl);
      const dialog = await screen.findByRole('dialog');
      await waitFor(() => expect(document.activeElement).toBe(dialog));
      await user.click(screen.getByRole('button', { name: 'Copy' }));
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      await waitFor(() => expect(document.activeElement).toBe(priorControl));

      await user.click(priorControl);
      await screen.findByRole('dialog');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(document.activeElement).toBe(priorControl));
    } finally {
      view.unmount();
      anchorElement.remove();
    }
  },
);

it('restores shadow focus after Escape and an action closes the popover', async () => {
  const isolatedRender = render(
    <ShadowRootHost portalStrategy="local-inline">
      <FocusRestorationScenario />
    </ShadowRootHost>,
  );
  const shadowRoot = requireShadowRoot(isolatedRender.container);
  const priorControl = await waitFor(() => {
    const element = shadowRoot.querySelector<HTMLButtonElement>('button');
    if (!element) throw new Error('prior focus control not rendered');
    return element;
  });

  priorControl.focus();
  fireEvent.click(priorControl);
  let dialog = await waitFor(() => {
    const element = shadowRoot.querySelector<HTMLElement>('[role="dialog"]');
    if (!element) throw new Error('isolated verse action popover not rendered');
    return element;
  });
  await waitFor(() => expect(shadowRoot.activeElement).toBe(dialog));

  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(shadowRoot.querySelector('[role="dialog"]')).toBeNull());
  expect(shadowRoot.activeElement).toBe(priorControl);

  fireEvent.click(priorControl);
  dialog = await waitFor(() => {
    const element = shadowRoot.querySelector<HTMLElement>('[role="dialog"]');
    if (!element) throw new Error('isolated verse action popover did not reopen');
    return element;
  });
  const copyButton = Array.from(dialog.querySelectorAll('button')).find(
    (button) => button.textContent === 'Copy',
  );
  if (!copyButton) throw new Error('copy action not rendered');
  fireEvent.pointerDown(copyButton);
  fireEvent.click(copyButton);
  await waitFor(() => expect(shadowRoot.querySelector('[role="dialog"]')).toBeNull());
  expect(shadowRoot.activeElement).toBe(priorControl);
});

it('preserves document focus through rejected and delayed outside closes', async () => {
  const user = userEvent.setup();
  render(<ControlledCloseScenario />);
  const priorControl = screen.getByRole('button', { name: 'Prior control' });
  const rejectedOutsideControl = screen.getByRole('button', { name: 'Reject outside close' });
  const delayedOutsideControl = screen.getByRole('button', { name: 'Delay outside close' });

  await user.click(priorControl);
  let dialog = await screen.findByRole('dialog');
  await user.click(rejectedOutsideControl);
  await waitFor(() => expect(screen.getByTestId('close-requests')).toHaveTextContent('1'));
  expect(dialog).toBeInTheDocument();
  expect(document.activeElement).toBe(rejectedOutsideControl);

  await user.click(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(document.activeElement).toBe(priorControl);

  await user.click(priorControl);
  dialog = await screen.findByRole('dialog');
  await user.click(delayedOutsideControl);
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(document.activeElement).toBe(delayedOutsideControl);
});

it('restores document focus without retaining another popover as its target', async () => {
  let setFirstOpen = (_open: boolean): void => undefined;
  let setSecondOpen = (_open: boolean): void => undefined;

  function TwoPopovers() {
    const [firstOpen, updateFirstOpen] = useState(false);
    const [secondOpen, updateSecondOpen] = useState(false);
    setFirstOpen = updateFirstOpen;
    setSecondOpen = updateSecondOpen;

    return (
      <>
        <button type="button">Prior control</button>
        <VerseActionPopover
          {...createDefaultProps()}
          open={firstOpen}
          onOpenChange={(nextOpen) => {
            if (nextOpen) updateFirstOpen(true);
          }}
        />
        <VerseActionPopover
          {...createDefaultProps()}
          open={secondOpen}
          onOpenChange={updateSecondOpen}
        />
      </>
    );
  }

  render(<TwoPopovers />);
  const priorControl = screen.getByRole('button', { name: 'Prior control' });
  priorControl.focus();

  act(() => setFirstOpen(true));
  await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
  act(() => setSecondOpen(true));
  await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(2));

  act(() => setFirstOpen(false));
  await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
  act(() => setSecondOpen(false));

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(document.activeElement).toBe(priorControl);
});

const viewport = rect(100, 300);
const firstVisible = rect(100, 132);
const lastVisible = rect(268, 300);

it('fades neither edge when the row fits (no overflow)', () => {
  expect(
    computeScrollFade({
      firstSwatch: firstVisible,
      lastSwatch: lastVisible,
      viewport,
      direction: 'ltr',
    }),
  ).toEqual({ left: false, right: false });
});

it('maps a clipped logical end to the right edge in LTR', () => {
  expect(
    computeScrollFade({
      firstSwatch: firstVisible,
      lastSwatch: rect(268, 320),
      viewport,
      direction: 'ltr',
    }),
  ).toEqual({ left: false, right: true });
});

it('maps both clipped logical edges in the middle of an LTR row', () => {
  expect(
    computeScrollFade({
      firstSwatch: rect(80, 112),
      lastSwatch: rect(288, 320),
      viewport,
      direction: 'ltr',
    }),
  ).toEqual({ left: true, right: true });
});

it('maps a clipped logical start to the right edge in RTL', () => {
  expect(
    computeScrollFade({
      firstSwatch: rect(288, 320),
      lastSwatch: lastVisible,
      viewport,
      direction: 'rtl',
    }),
  ).toEqual({ left: false, right: true });
});

it('maps a clipped logical end to the left edge in RTL', () => {
  expect(
    computeScrollFade({
      firstSwatch: firstVisible,
      lastSwatch: rect(80, 112),
      viewport,
      direction: 'rtl',
    }),
  ).toEqual({ left: true, right: false });
});

it('tolerates sub-pixel slack at every viewport edge', () => {
  expect(
    computeScrollFade({
      firstSwatch: rect(99.5, 131.5),
      lastSwatch: rect(268.5, 300.5),
      viewport,
      direction: 'ltr',
    }),
  ).toEqual({ left: false, right: false });
});

it('renders the RTL logical-start fade on the physical right edge', () => {
  render(
    <InterfaceDirectionProvider direction="rtl">
      <VerseActionPopover {...createDefaultProps()} />
    </InterfaceDirectionProvider>,
  );
  const swatchRow = screen.getByRole('group', { name: 'Highlight colors' });
  const swatches = swatchRow.querySelectorAll('button');
  vi.spyOn(swatchRow, 'getBoundingClientRect').mockReturnValue(rect(100, 300));
  vi.spyOn(swatches[0]!, 'getBoundingClientRect').mockReturnValue(rect(288, 320));
  vi.spyOn(swatches[swatches.length - 1]!, 'getBoundingClientRect').mockReturnValue(rect(268, 300));

  fireEvent.scroll(swatchRow);

  expect(swatchRow.style.maskImage).toContain('to right,#000 0');
  expect(swatchRow.style.maskImage).toContain('transparent 100%');
});

function rect(left: number, right: number): DOMRect {
  // SAFETY: computeScrollFade reads only the horizontal edges from this test rectangle.
  return { left, right } as DOMRect;
}
