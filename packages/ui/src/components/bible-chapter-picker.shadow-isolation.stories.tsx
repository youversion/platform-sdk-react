import type { Meta, StoryObj } from '@storybook/react-vite';
import type { BibleBook } from '@youversion/platform-core';
import { YouVersionContext, type HookOverrides } from '@youversion/platform-react-hooks';
import { useContext, useState, type ReactNode } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { tabbable } from 'tabbable';
import { waitFor, waitForElement, waitForShadowRoot } from '../test/storybook-dom';
import { BibleChapterPicker } from './bible-chapter-picker';

const FIXTURE_BOOKS: BibleBook[] = [
  {
    id: 'GEN',
    title: 'Genesis',
    full_title: 'Genesis',
    abbreviation: 'Gen',
    canon: 'old_testament',
    chapters: Array.from({ length: 11 }, (_, index) => ({
      id: String(index + 1),
      passage_id: `GEN.${index + 1}`,
      title: String(index + 1),
    })),
  },
  {
    id: 'EXO',
    title: 'Exodus',
    full_title: 'Exodus',
    abbreviation: 'Exod',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: 'EXO.1', title: '1' }],
  },
  {
    id: 'LEV',
    title: 'Leviticus',
    full_title: 'Leviticus',
    abbreviation: 'Lev',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: 'LEV.1', title: '1' }],
  },
  {
    id: 'NUM',
    title: 'Numbers',
    full_title: 'Numbers',
    abbreviation: 'Num',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: 'NUM.1', title: '1' }],
  },
  {
    id: 'DEU',
    title: 'Deuteronomy',
    full_title: 'Deuteronomy',
    abbreviation: 'Deut',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: 'DEU.1', title: '1' }],
  },
  {
    id: 'JOS',
    title: 'Joshua',
    full_title: 'Joshua',
    abbreviation: 'Josh',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: 'JOS.1', title: '1' }],
  },
  {
    id: 'JDG',
    title: 'Judges',
    full_title: 'Judges',
    abbreviation: 'Judg',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: 'JDG.1', title: '1' }],
  },
  {
    id: 'RUT',
    title: 'Ruth',
    full_title: 'Ruth',
    abbreviation: 'Ruth',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: 'RUT.1', title: '1' }],
  },
  {
    id: '1SA',
    title: '1 Samuel',
    full_title: '1 Samuel',
    abbreviation: '1 Sam',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: '1SA.1', title: '1' }],
  },
  {
    id: '1KI',
    title: '1 Kings',
    full_title: '1 Kings',
    abbreviation: '1 Kgs',
    canon: 'old_testament',
    chapters: [{ id: '1', passage_id: '1KI.1', title: '1' }],
  },
  {
    id: 'PSA',
    title: 'Psalms',
    full_title: 'Psalms',
    abbreviation: 'Ps',
    canon: 'old_testament',
    chapters: Array.from({ length: 150 }, (_, index) => ({
      id: String(index + 1),
      passage_id: `PSA.${index + 1}`,
      title: String(index + 1),
    })),
  },
  {
    id: 'MAT',
    title: 'Matthew',
    full_title: 'Matthew',
    abbreviation: 'Matt',
    canon: 'new_testament',
    chapters: Array.from({ length: 5 }, (_, index) => ({
      id: String(index + 1),
      passage_id: `MAT.${index + 1}`,
      title: String(index + 1),
    })),
  },
];

const HOOK_OVERRIDES = {
  useBooks: () => ({
    books: { data: FIXTURE_BOOKS, next_page_token: null },
    loading: false,
    error: null,
    refetch: () => undefined,
  }),
} satisfies HookOverrides;

function FixtureProviders({ children }: { children: ReactNode }): ReactNode {
  const parentContext = useContext(YouVersionContext);
  const value = parentContext
    ? { ...parentContext, hookOverrides: HOOK_OVERRIDES }
    : { appKey: 'test', hookOverrides: HOOK_OVERRIDES };

  return <YouVersionContext.Provider value={value}>{children}</YouVersionContext.Provider>;
}

function AutomaticBibleChapterPicker(): React.ReactNode {
  const [book, setBook] = useState('MAT');
  const [chapter, setChapter] = useState('5');

  return (
    <BibleChapterPicker.Root
      book={book}
      onBookChange={setBook}
      chapter={chapter}
      onChapterChange={setChapter}
      versionId={111}
    >
      <BibleChapterPicker.Trigger>
        {({ currentBook, chapterLabel }) => (
          <button
            type="button"
            className="consumer-chapter-trigger yv:rounded-md yv:px-4 yv:py-2"
            data-consumer-attribute="preserved"
            style={{ backgroundColor: 'rgb(12, 34, 56)', color: 'rgb(255, 255, 255)' }}
          >
            {currentBook?.title} {chapterLabel}
          </button>
        )}
      </BibleChapterPicker.Trigger>
    </BibleChapterPicker.Root>
  );
}

function StandaloneBibleChapterPicker(): React.ReactNode {
  return (
    <BibleChapterPicker.Root
      defaultBook="GEN"
      defaultChapter="1"
      versionId={111}
      onChapterPickerPress={() => undefined}
    >
      <div data-testid="standalone-chapter-host" style={{ blockSize: '9rem', overflowY: 'auto' }}>
        <div style={{ blockSize: '4rem' }} />
        <div
          data-testid="standalone-chapter-panel"
          style={{ inlineSize: '20rem', maxBlockSize: '12rem', overflowY: 'auto' }}
        >
          <BibleChapterPicker.Content />
        </div>
      </div>
    </BibleChapterPicker.Root>
  );
}

const meta = {
  title: 'Components/BibleChapterPicker/Shadow isolation',
  component: AutomaticBibleChapterPicker,
  tags: ['integration', 'shadow-dom'],
  parameters: { layout: 'centered' },
} satisfies Meta<typeof AutomaticBibleChapterPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const PublicRootJourney: Story = {
  render: () => (
    <FixtureProviders>
      <div
        data-testid="clipping-container"
        style={{ inlineSize: 180, blockSize: 56, overflow: 'hidden', transform: 'translateZ(0)' }}
      >
        <AutomaticBibleChapterPicker />
      </div>
    </FixtureProviders>
  ),
  play: async ({ canvasElement }) => {
    const clippingContainer = await waitForElement<HTMLElement>(
      canvasElement,
      '[data-testid="clipping-container"]',
      'clipping container not rendered',
    );
    const root = await waitForShadowRoot(clippingContainer);
    await expect(canvasElement.querySelectorAll('[data-yv-shadow-host]')).toHaveLength(1);
    await expect(root.querySelectorAll('[data-yv-shadow-host]')).toHaveLength(0);

    const trigger = await waitForElement<HTMLButtonElement>(
      root,
      'button.consumer-chapter-trigger',
      'chapter picker trigger not rendered',
    );
    await expect(trigger).toHaveTextContent(/matthew 5/i);
    await expect(trigger).toHaveAttribute('data-consumer-attribute', 'preserved');
    await expect(trigger).toHaveStyle({
      backgroundColor: 'rgb(12, 34, 56)',
      color: 'rgb(255, 255, 255)',
    });
    const triggerStyle = getComputedStyle(trigger);
    const embeddedBorderRadius = triggerStyle.borderRadius;
    const paddingUnit = trigger.ownerDocument.createElement('div');
    paddingUnit.style.blockSize = '1rem';
    root.append(paddingUnit);
    const rem = Number.parseFloat(getComputedStyle(paddingUnit).blockSize);
    paddingUnit.remove();
    await expect(Number.parseFloat(triggerStyle.paddingBlockStart)).toBeCloseTo(rem / 2);
    await expect(Number.parseFloat(triggerStyle.paddingInlineStart)).toBeCloseTo(rem);
    await expect(embeddedBorderRadius).not.toBe('0px');

    const hostileStyle = canvasElement.ownerDocument.createElement('style');
    hostileStyle.textContent = `
      .consumer-chapter-trigger {
        background-color: rgb(185, 28, 28) !important;
        border-radius: 0 !important;
        color: rgb(255, 255, 0) !important;
      }
    `;
    try {
      canvasElement.ownerDocument.head.append(hostileStyle);
      await expect(getComputedStyle(trigger).backgroundColor).toBe('rgb(12, 34, 56)');
      await expect(getComputedStyle(trigger).borderRadius).toBe(embeddedBorderRadius);
      await expect(getComputedStyle(trigger).color).toBe('rgb(255, 255, 255)');
    } finally {
      hostileStyle.remove();
    }

    const exitAnimationStyle = canvasElement.ownerDocument.createElement('style');
    exitAnimationStyle.textContent = `
      @keyframes yv-test-retain-on-close {
        from { opacity: 1; }
        to { opacity: 0.99; }
      }
      [data-slot='popover-content'][data-state='closed'] {
        animation: yv-test-retain-on-close 2000ms linear !important;
      }
    `;
    root.append(exitAnimationStyle);

    trigger.click();
    await Promise.resolve();
    const topLayer = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
    if (!topLayer) throw new Error('local top-layer container not created synchronously');
    let panel = topLayer.querySelector<HTMLElement>('[data-slot="popover-content"]');
    if (!panel) throw new Error('chapter picker panel not rendered synchronously');
    // Keep overflow deterministic instead of relying on the browser-test viewport height.
    panel.style.blockSize = '24rem';
    await expect(trigger.getRootNode()).toBe(root);
    await expect(panel.getRootNode()).toBe(root);
    await expect(topLayer.matches(':popover-open')).toBe(true);
    await expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
    // SAFETY: The reflected-ARIA property is still a draft; verify browser support before use.
    const reflectedControls = (
      trigger as HTMLElement & { ariaControlsElements?: readonly Element[] }
    ).ariaControlsElements;
    if (!reflectedControls) throw new Error('browser did not expose ariaControlsElements');
    await expect(reflectedControls).toEqual([panel]);

    let panelQueries = within(panel);
    const closeButton = panelQueries.getByRole('button', { name: 'Close' });
    const genesisBook = panelQueries.getByRole('button', { name: /genesis/i });
    const exodusBook = panelQueries.getByRole('button', { name: /exodus/i });
    const leviticusBook = panelQueries.getByRole('button', { name: /leviticus/i });
    const firstKingsBook = panelQueries.getByRole('button', { name: /1 kings/i });
    const psalmsBook = panelQueries.getByRole('button', { name: /psalms/i });
    const bookList = await waitForElement<HTMLElement>(
      panel,
      '[data-slot="accordion"]',
      'book list not rendered',
    );
    await expect(bookList).toHaveAttribute('tabindex', '-1');
    const initialSearch = panelQueries.getByPlaceholderText(/search/i);
    const lastChapterButton = panelQueries.getByRole('button', { name: '5' });
    const openingPanelWindow = panel.ownerDocument.defaultView;
    if (!openingPanelWindow) throw new Error('chapter picker window not available');
    await new Promise<void>((resolve) =>
      openingPanelWindow.requestAnimationFrame(() =>
        openingPanelWindow.requestAnimationFrame(() => resolve()),
      ),
    );
    await expect(root.activeElement).toBe(panel);
    trigger.click();
    await waitFor(async () => {
      await expect(panel).toHaveAttribute('data-state', 'closed');
      await expect(topLayer).toContainElement(panel);
    });
    const initialPanelWindow = panel.ownerDocument.defaultView;
    if (!initialPanelWindow) throw new Error('chapter picker window not available');
    await new Promise<void>((resolve) =>
      initialPanelWindow.requestAnimationFrame(() =>
        initialPanelWindow.requestAnimationFrame(() => resolve()),
      ),
    );
    trigger.click();
    await waitFor(async () => {
      await expect(topLayer.querySelector('[data-slot="popover-content"]')).toBe(panel);
      await expect(panel).toHaveAttribute('data-state', 'open');
    });
    await waitFor(async () => {
      await expect(root.activeElement).toBe(panel);
    });
    genesisBook.focus({ preventScroll: true });
    const focusedBookListScrollTop = bookList.scrollTop;
    const focusedPanelScrollTop = panel.scrollTop;
    await expect(root.activeElement).toBe(genesisBook);
    await expect(bookList.scrollTop).toBe(focusedBookListScrollTop);
    await expect(panel.scrollTop).toBe(focusedPanelScrollTop);
    panel.focus({ preventScroll: true });
    exitAnimationStyle.remove();
    await userEvent.tab({ shift: true });
    await expect(root.activeElement).toBe(initialSearch);
    const tabOrder = tabbable(panel, { getShadowRoot: true });
    await expect(tabOrder.at(-2)).toBe(lastChapterButton);
    await expect(tabOrder.at(-1)).toBe(initialSearch);
    await expect(bookList.scrollHeight).toBeGreaterThan(bookList.clientHeight);
    await expect(getComputedStyle(panel).overflowY).toBe('auto');
    panel.style.blockSize = '10rem';
    bookList.scrollTop = 0;
    const clippedBookRect = firstKingsBook.getBoundingClientRect();
    const initialListRect = bookList.getBoundingClientRect();
    await expect(clippedBookRect.bottom).toBeGreaterThan(initialListRect.bottom);
    if (__YV_STORYBOOK_VITEST__) {
      const { userEvent: browserUserEvent } = await import('vitest/browser');
      const bookTriggers = Array.from(
        panel.querySelectorAll<HTMLElement>('[data-slot="accordion-trigger"]'),
      );
      genesisBook.focus();
      for (let index = 0; index < bookTriggers.indexOf(firstKingsBook); index += 1) {
        await browserUserEvent.keyboard('{ArrowDown}');
      }
      await waitFor(async () => {
        await expect(root.activeElement).toBe(firstKingsBook);
        const bookRect = firstKingsBook.getBoundingClientRect();
        const listRect = bookList.getBoundingClientRect();
        await expect(bookRect.top).toBeGreaterThanOrEqual(listRect.top - 1);
        await expect(bookRect.bottom).toBeLessThanOrEqual(listRect.bottom + 1);
        const style = getComputedStyle(firstKingsBook);
        await expect(style.boxShadow).toContain('inset');
        await expect(style.boxShadow).toContain('0px 0px 0px 3px');
        await expect(style.getPropertyValue('--tw-ring-color').trim()).toBe(
          style.getPropertyValue('--yv-ring').trim(),
        );
        await expect(Number.parseFloat(style.paddingInlineStart)).toBeGreaterThanOrEqual(3);
        await expect(Number.parseFloat(style.paddingInlineEnd)).toBeGreaterThanOrEqual(3);
      });
      await browserUserEvent.keyboard('{ArrowDown}');
      await expect(root.activeElement).toBe(psalmsBook);
      await browserUserEvent.keyboard('{Enter}');
      await waitFor(async () => await expect(psalmsBook).toHaveAttribute('aria-expanded', 'true'));
      const expandedPsalms = psalmsBook.closest<HTMLElement>('[data-slot="accordion-item"]');
      if (!expandedPsalms) throw new Error('expanded Psalms item not rendered');
      const firstPsalmsChapter = within(expandedPsalms).getByRole('button', { name: '1' });
      await waitFor(async () => {
        await expect(expandedPsalms.scrollHeight).toBeGreaterThan(bookList.clientHeight);
      });
      await waitFor(async () => {
        await expect(root.activeElement).toBe(psalmsBook);
        if (!panel) throw new Error('chapter picker panel not rendered');
        const panelRect = panel.getBoundingClientRect();
        const listRect = bookList.getBoundingClientRect();
        await expect(psalmsBook.getBoundingClientRect().top).toBeGreaterThanOrEqual(
          Math.max(panelRect.top, listRect.top) - 1,
        );
        await expect(firstPsalmsChapter.getBoundingClientRect().bottom).toBeLessThanOrEqual(
          Math.min(panelRect.bottom, listRect.bottom) + 1,
        );
      });
      panel.style.blockSize = '24rem';
      await browserUserEvent.keyboard('{Enter}');
      await waitFor(async () => await expect(psalmsBook).toHaveAttribute('aria-expanded', 'false'));
      panel.focus({ preventScroll: true });
      await userEvent.tab();
      await expect(root.activeElement).toBe(closeButton);
      const forwardTraversalKey = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
        ? '{Alt>}{Tab}{/Alt}'
        : '{Tab}';
      await browserUserEvent.keyboard(forwardTraversalKey);
      await expect(root.activeElement).toBe(genesisBook);
      await browserUserEvent.keyboard(forwardTraversalKey);
      await expect(root.activeElement).toBe(exodusBook);
      await browserUserEvent.keyboard(forwardTraversalKey);
      await expect(root.activeElement).toBe(leviticusBook);
    }
    await userEvent.click(closeButton);
    await waitFor(async () => {
      await expect(topLayer.querySelector('[data-slot="popover-content"]')).toBeNull();
      await expect(root.activeElement).toBe(trigger);
    });

    await userEvent.click(trigger);
    panel = await waitForElement<HTMLElement>(
      topLayer,
      '[data-slot="popover-content"]',
      'chapter picker panel did not reopen',
    );
    panelQueries = within(panel);
    const filteredGenesisBook = panelQueries.getByRole('button', { name: /genesis/i });
    const search = panelQueries.getByPlaceholderText(/search/i);
    await userEvent.type(search, 'g');
    const panelWindow = panel.ownerDocument.defaultView;
    if (!panelWindow) throw new Error('chapter picker window not available');
    await new Promise<void>((resolve) =>
      panelWindow.requestAnimationFrame(() => panelWindow.requestAnimationFrame(() => resolve())),
    );
    await expect(root.activeElement).toBe(search);
    await waitFor(async () => {
      await expect(search).toHaveValue('g');
      await expect(filteredGenesisBook).toBeVisible();
      await expect(panelQueries.queryByRole('button', { name: /exodus/i })).toBeNull();
    });
    await userEvent.click(filteredGenesisBook);
    await userEvent.click(await panelQueries.findByRole('button', { name: '11' }));

    await waitFor(async () => {
      await expect(trigger).toHaveTextContent(/genesis 11/i);
      await expect(topLayer.querySelector('[data-slot="popover-content"]')).toBeNull();
      await expect(root.activeElement).toBe(trigger);
    });
  },
};

export const StandaloneContentSupportsArrowNavigationInConsumerScroll: Story = {
  render: () => (
    <FixtureProviders>
      <StandaloneBibleChapterPicker />
    </FixtureProviders>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const shell = await waitForElement<HTMLElement>(
      root,
      '[data-testid="standalone-chapter-panel"]',
      'standalone chapter panel not rendered',
    );
    const host = shell.parentElement;
    if (!host) throw new Error('standalone chapter host not rendered');
    const matthewBook = within(shell).getByRole('button', { name: /matthew/i });
    host.scrollTop = 0;
    shell.scrollTop = 0;
    const initialShellRect = shell.getBoundingClientRect();
    await expect(matthewBook.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      initialShellRect.bottom,
    );

    if (__YV_STORYBOOK_VITEST__) {
      const { userEvent: browserUserEvent } = await import('vitest/browser');
      const bookTriggers = Array.from(
        shell.querySelectorAll<HTMLElement>('[data-slot="accordion-trigger"]'),
      );
      bookTriggers[0]!.focus();
      for (let index = 0; index < bookTriggers.indexOf(matthewBook); index += 1) {
        await browserUserEvent.keyboard('{ArrowDown}');
      }
      await waitFor(async () => {
        await expect(root.activeElement).toBe(matthewBook);
        await expect(shell.scrollTop).toBeGreaterThan(0);
        const bookRect = matthewBook.getBoundingClientRect();
        const shellRect = shell.getBoundingClientRect();
        await expect(bookRect.top).toBeGreaterThanOrEqual(shellRect.top - 1);
        await expect(bookRect.bottom).toBeLessThanOrEqual(shellRect.bottom + 1);
        await expect(getComputedStyle(matthewBook).boxShadow).toContain('inset');
      });
    }
  },
};

export const ExplicitLightThemeUnderDarkProvider: Story = {
  render: () => (
    <YouVersionContext.Provider
      value={{ appKey: 'test', theme: 'dark', hookOverrides: HOOK_OVERRIDES }}
    >
      <BibleChapterPicker.Root background="light" book="MAT" chapter="5" versionId={111}>
        <BibleChapterPicker.Trigger />
      </BibleChapterPicker.Root>
    </YouVersionContext.Provider>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const wrapper = await waitForElement<HTMLElement>(
      root,
      '[data-yv-shadow-content-wrapper]',
      'shadow content wrapper not rendered',
    );
    await expect(wrapper).toHaveAttribute('data-yv-theme', 'light');

    const trigger = await waitForElement<HTMLButtonElement>(
      root,
      '[data-slot="popover-trigger"]',
      'chapter picker trigger not rendered',
    );
    await userEvent.click(trigger);

    const inputGroup = await waitForElement<HTMLElement>(
      root,
      '[data-slot="input-group"]',
      'chapter picker search input not rendered',
    );
    await waitFor(async () => {
      await expect(getComputedStyle(inputGroup).backgroundColor).toBe('rgb(255, 255, 255)');
    });
  },
};
