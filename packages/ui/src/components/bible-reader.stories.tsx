import {
  checkMotionPreferences,
  checkSwatchHover,
  expectButtonEdgesHitTestable,
} from '../test/storybook-motion';
import { isBuiltInVerseAction } from './verse-action-popover';
import i18n from '@/i18n';
import { expandPassageId } from '@/lib/highlight-projection';
import {
  INTER_FONT,
  readerFontStack,
  SOURCE_SERIF_FONT,
  UNTITLED_SERIF_FONT,
} from '@/lib/verse-html-utils';
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  YouVersionPlatformConfiguration,
  YouVersionUserInfo,
  type Highlight,
} from '@youversion/platform-core';
import { YouVersionAuthContext } from '@youversion/platform-react-hooks';
import { delay, http, HttpResponse } from 'msw';
import { useState } from 'react';
import { expect, fn, screen, spyOn, userEvent, waitFor, within } from 'storybook/test';
import mockBibles from '../test/mock-data/bibles.json';
import { globalHandlers } from '../test/mocks/handlers';
import { setupAuthenticatedUser } from '../test/utils';
import {
  BibleReader,
  type BibleReaderHighlightIntent,
  type BibleReaderRootProps,
} from './bible-reader';
import { VerseActionPopover } from './verse-action-popover';
import {
  clickStoryElement,
  verifyNativeBrowserKey,
  getBackgroundColorChannels,
  waitForShadowContent,
  waitForShadowRoot,
} from '@/test/storybook-dom';
import { createBibleReaderRecovery } from '@/test/shadow-recovery-mocks';
import { ShadowRecoveryStoryProvider } from '@/test/shadow-recovery-provider';

const bibleReaderRecovery = createBibleReaderRecovery();

async function getReaderStory(canvasElement: HTMLElement) {
  const root = await waitForShadowRoot(canvasElement);
  const content = await waitForShadowContent(root);
  return { root, reader: within(content) };
}

async function getReaderOverlay(root: ShadowRoot) {
  const overlay = await waitFor(() => {
    const element = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
    if (!element) throw new Error('reader overlay not rendered');
    return element;
  });
  return within(overlay);
}

async function getPickerQueries(container: ParentNode, triggerName: RegExp | string) {
  return waitFor(() => {
    for (const host of container.querySelectorAll<HTMLElement>('[data-yv-shadow-host]')) {
      if (!host.shadowRoot) continue;
      const content = host.shadowRoot.querySelector<HTMLElement>(
        '[data-yv-shadow-content-wrapper]',
      );
      if (!content) continue;
      const picker = within(content);
      const trigger = picker.queryByRole('button', { name: triggerName });
      if (trigger) return { root: host.shadowRoot, picker, trigger };
    }
    throw new Error('picker shadow root not rendered');
  });
}

async function getPickerOverlay(root: ShadowRoot) {
  return waitFor(() => {
    const overlay = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
    if (!overlay) throw new Error('picker overlay not rendered');
    return within(overlay);
  });
}

type PathParams = {
  id?: string | readonly string[];
  usfm?: string | readonly string[];
};

function isPathParamText(value: string | readonly string[] | undefined): value is string {
  return Object.prototype.toString.call(value) === '[object String]';
}

function firstPathParam(value: string | readonly string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (isPathParamText(value)) return value;
  return value[0];
}

const withShadowRecoveryProvider = (Story: React.ComponentType) => (
  <ShadowRecoveryStoryProvider apiHost={bibleReaderRecovery.apiHost}>
    <Story />
  </ShadowRecoveryStoryProvider>
);

const meta: Meta<typeof BibleReader.Root> = {
  title: 'Components/BibleReader',
  component: BibleReader.Root,
  parameters: {
    layout: 'fullscreen',
  },
  beforeEach: async () => {
    localStorage.clear();

    const { YouVersionAPIUsers } = await import('@youversion/platform-core');

    const signInMock = fn().mockImplementation(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
      return {
        accessToken: 'mock-token',
        errorMsg: null,
        yvpUserId: 'mock-user-id',
      };
    });

    spyOn(YouVersionAPIUsers, 'signIn')
      .mockImplementation(signInMock)
      .mockName('YouVersionAPIUsers.signIn');
  },
  argTypes: {
    versionId: {
      control: 'number',
      description: 'The Bible version ID to display',
    },
    fontSize: {
      control: { type: 'range', min: 8, max: 24, step: 1 },
      description: 'Font size in pixels',
    },
    lineSpacing: {
      control: 'select',
      options: [1.45, 1.7, 2.0],
      description: 'Line spacing (line-height multiplier)',
    },
    fontFamily: {
      control: 'select',
      options: [UNTITLED_SERIF_FONT, INTER_FONT],
      description: 'Font family',
    },
    showVerseNumbers: {
      control: 'boolean',
      description: 'Show verse numbers',
    },
    scriptureDirection: {
      control: 'select',
      options: ['ltr', 'rtl'],
      description: 'Explicit scripture direction for the shared Bible renderer',
    },
    background: {
      table: { disable: true },
    },
  },
};

export default meta;
type Story = StoryObj<typeof BibleReader.Root>;

/**
 * Default uncontrolled story: Component manages its own state with John 1 NIV as default
 */
export const Default: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    lineSpacing: 1.7,
    fontFamily: INTER_FONT,
    showVerseNumbers: true,
  },
  render: (args) => (
    <div className="yv:h-screen yv:bg-background">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
    await expect(verseContainer).toBeInTheDocument();

    const themeContainer = root.querySelector('[data-yv-theme="light"]');
    await expect(themeContainer).toBeInTheDocument();

    const settingsButton = reader.getByRole('button', { name: /settings/i });
    await userEvent.click(settingsButton);
    const settings = await getReaderOverlay(root);

    await waitFor(async () => {
      await expect(await settings.findByText('Reader Settings')).toBeInTheDocument();
    });

    const fontButtons = settings.getAllByRole('button', { name: /font/i });
    await expect(fontButtons.length).toBe(4);

    const decreaseFontButton = settings.getByTestId('decrease-font-size');
    const increaseFontButton = settings.getByTestId('increase-font-size');

    await userEvent.click(increaseFontButton);
    await expect(localStorage.getItem('youversion-platform:reader:font-size')).toBe('18');
    await userEvent.click(increaseFontButton);
    await expect(localStorage.getItem('youversion-platform:reader:font-size')).toBe('20');
    await expect(increaseFontButton).toBeDisabled();

    await userEvent.click(decreaseFontButton);
    await userEvent.click(decreaseFontButton);
    await expect(localStorage.getItem('youversion-platform:reader:font-size')).toBe('16');
    await userEvent.click(decreaseFontButton);
    await userEvent.click(decreaseFontButton);
    await expect(localStorage.getItem('youversion-platform:reader:font-size')).toBe('12');
    await expect(decreaseFontButton).toBeDisabled();

    const interButton = settings.getByRole('button', { name: /inter/i });
    const untitledSerifButton = settings.getByRole('button', { name: /untitled/i });

    await userEvent.click(untitledSerifButton);
    await expect(localStorage.getItem('youversion-platform:reader:font-family')).toBe(
      UNTITLED_SERIF_FONT,
    );

    await userEvent.click(interButton);
    await expect(localStorage.getItem('youversion-platform:reader:font-family')).toBe(INTER_FONT);
  },
};

export const ChapterNavigationMotion: Story = {
  ...Default,
  tags: ['integration'],
  decorators: [withShadowRecoveryProvider],
  parameters: { msw: { handlers: [...bibleReaderRecovery.handlers, ...globalHandlers] } },
  play: async ({ canvasElement }) => {
    const { root, picker, trigger } = await getPickerQueries(
      canvasElement,
      /change bible book and chapter/i,
    );
    const browser = __YV_STORYBOOK_VITEST__ ? await import('vitest/browser') : undefined;
    const next = picker.getByRole('button', { name: 'Next chapter' });
    const previous = picker.getByRole('button', { name: 'Previous chapter' });
    await waitFor(() => expect(next).toBeEnabled());

    await checkMotionPreferences(async (reduced) => {
      for (const [button, chapter] of [
        [next, '2'],
        [previous, '1'],
      ] as const) {
        if (browser?.server.provider === 'playwright') {
          // Synthetic pointer events do not apply :active. Measure before releasing.
          const arrow = button.querySelector('svg');
          if (!arrow) throw new Error('Missing chapter arrow');
          await browser.userEvent.hover(button);
          const top = arrow.getBoundingClientRect().top;
          await browser.commands.setMouseButton('down');
          try {
            await expect(button.matches(':active')).toBe(true);
            await Promise.all(arrow.getAnimations().map((animation) => animation.finished));
            await expect(arrow.getBoundingClientRect().top - top).toBeCloseTo(reduced ? 0 : 1, 1);
          } finally {
            await browser.commands.setMouseButton('up');
          }
        } else {
          await userEvent.click(button);
        }
        await waitFor(() => expect(trigger).toHaveTextContent('John' + chapter));
      }
    });

    await userEvent.click(trigger);
    const overlay = await getPickerOverlay(root);
    const book = await overlay.findByRole('button', { name: 'John' });
    const chevron = book.querySelector('svg');
    const list = book
      .closest('[data-slot="accordion-item"]')
      ?.querySelector('[data-slot="accordion-content"]');
    if (!chevron || !list) throw new Error('Missing chapter controls');
    await checkMotionPreferences(async (reduced) => {
      for (const open of [false, true]) {
        await userEvent.click(book);
        await expect(book).toHaveAttribute('aria-expanded', String(open));
        await expect(getComputedStyle(list).animationName).toBe(
          reduced ? 'none' : open ? 'accordion-down' : 'accordion-up',
        );
        await expect(getComputedStyle(chevron).transitionProperty.includes('rotate')).toBe(
          !reduced,
        );
        await Promise.all(
          [...list.getAnimations(), ...chevron.getAnimations()].map(
            (animation) => animation.finished,
          ),
        );
        await expect(getComputedStyle(chevron).rotate).toBe(open ? '180deg' : 'none');
        await waitFor(() => expect(list.checkVisibility()).toBe(open));
      }
    });
  },
};

export const SettingsCloseShowsFocusThroughToolbar: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-fresh-process'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
  },
  render: (args) => (
    <BibleReader.Root {...args}>
      <BibleReader.Toolbar search="none" />
    </BibleReader.Root>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    const versionButton = await reader.findByRole('button', {
      name: i18n.t('changeBibleVersionAriaLabel'),
    });
    const settingsButton = reader.getByRole('button', { name: i18n.t('settingsAriaLabel') });
    versionButton.focus({ preventScroll: true });
    const forwardKey = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
      ? '{Alt>}{Tab}{/Alt}'
      : '{Tab}';
    const nativeKeyAvailable = await verifyNativeBrowserKey(forwardKey, async () => {
      await expect(root.activeElement).toBe(settingsButton);
      await expect(settingsButton.matches(':focus-visible')).toBe(true);
    });
    if (!nativeKeyAvailable) return;
    await verifyNativeBrowserKey('{Enter}', async () => {
      const overlay = await getReaderOverlay(root);
      await expect(overlay.getByRole('dialog')).toHaveAttribute('data-state', 'open');
    });
    const settings = await getReaderOverlay(root);
    const closeButton = await settings.findByRole('button', { name: i18n.t('close') });
    const dialog = closeButton.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error('reader settings dialog not rendered');
    dialog.focus({ preventScroll: true });
    await verifyNativeBrowserKey(forwardKey, async () => {
      await expect(root.activeElement).toBe(closeButton);
    });
    const focusedIndicator = await waitFor(async () => {
      // CI WebKit can stall the popover fade and focus-ring transition past the
      // waitFor window, so assert the settled styles rather than racing them.
      for (const animation of root.getAnimations()) {
        if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
      }
      await expect(root.activeElement).toBe(closeButton);
      await expect(closeButton).toBeVisible();
      await expect(closeButton.matches(':focus-visible')).toBe(true);
      const style = getComputedStyle(closeButton);
      await expect(style.boxShadow).toContain('inset');
      await expect(style.boxShadow).toContain('0px 0px 0px 3px');
      await expect(style.getPropertyValue('--tw-ring-color').trim()).toBe(
        style.getPropertyValue('--yv-ring').trim(),
      );
      return { boxShadow: style.boxShadow, outline: style.outline };
    });

    await userEvent.click(settings.getByTestId('decrease-font-size'));
    await waitFor(async () => {
      const unfocusedStyle = getComputedStyle(closeButton);
      await expect({
        boxShadow: unfocusedStyle.boxShadow,
        outline: unfocusedStyle.outline,
      }).not.toEqual(focusedIndicator);
    });
  },
};

export const VerseSelectionReanchoringDismissalAndFocusRestoration: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-fresh-process'],
  args: {
    defaultVersionId: 111,
    lineSpacing: 1.7,
    fontFamily: INTER_FONT,
    showVerseNumbers: true,
  },
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/fonts/1/stylesheet', () =>
          HttpResponse.text('', { headers: { 'Content-Type': 'text/css' } }),
        ),
        ...globalHandlers,
      ],
    },
  },
  render: (args) => (
    <div className="yv:grid yv:h-screen yv:grid-rows-[auto_1fr] yv:bg-background">
      <button type="button" data-testid="outside-reader-control" autoFocus>
        Outside reader
      </button>
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const firstVerse = await waitFor(
      () => {
        const element = root.querySelector<HTMLElement>('.yv-v[v="1"]');
        if (!element) throw new Error('first verse not rendered');
        return element;
      },
      { timeout: 10000 },
    );
    const secondSelectedVerse = root.querySelector<HTMLElement>('.yv-v[v="10"]');
    const secondSelectedVerseLabel = secondSelectedVerse?.querySelector<HTMLElement>('.yv-vlbl');
    const outsideControl = canvasElement.querySelector<HTMLButtonElement>(
      '[data-testid="outside-reader-control"]',
    );
    if (!secondSelectedVerse || !secondSelectedVerseLabel || !outsideControl)
      throw new Error('reader interaction controls not rendered');

    const ownerDocument = canvasElement.ownerDocument;
    await waitFor(() => expect(ownerDocument.activeElement).toBe(outsideControl));
    await userEvent.click(firstVerse);
    const overlay = await waitFor(() => {
      const element = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
      if (!element) throw new Error('reader verse-action overlay not mounted');
      return element;
    });
    const reader = within(overlay);
    let dialog = await reader.findByRole('dialog');

    await expect(dialog.getRootNode()).toBe(root);
    await expect(root.contains(dialog)).toBe(true);
    await waitFor(() => expect(root.activeElement).toBe(dialog));

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(reader.queryByRole('dialog')).not.toBeInTheDocument(), {
      timeout: 10000,
    });
    await expect(ownerDocument.activeElement).toBe(outsideControl);

    const externalShadowHost = ownerDocument.createElement('div');
    const externalShadowRoot = externalShadowHost.attachShadow({ mode: 'open' });
    const externalShadowControl = ownerDocument.createElement('button');
    externalShadowControl.textContent = 'External shadow control';
    externalShadowRoot.append(externalShadowControl);
    outsideControl.after(externalShadowHost);
    externalShadowControl.focus();
    await expect(externalShadowRoot.activeElement).toBe(externalShadowControl);

    await userEvent.click(firstVerse);
    dialog = await reader.findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(dialog).not.toBeInTheDocument(), { timeout: 10000 });
    await expect(externalShadowRoot.activeElement).toBe(externalShadowControl);
    externalShadowHost.remove();
    outsideControl.focus();

    await userEvent.click(firstVerse);
    dialog = await reader.findByRole('dialog');
    // Radix disables animations until placement completes. Measure after both
    // so initial positioning or animation cannot count as verse reanchoring.
    await waitFor(() => expect(dialog.style.animation).not.toBe('none'));
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const firstDialogRect = dialog.getBoundingClientRect();

    await expect(secondSelectedVerseLabel).toBeVisible();
    await expect(secondSelectedVerseLabel).toHaveTextContent('10');
    await clickStoryElement(secondSelectedVerseLabel);
    await expect(firstVerse).toHaveClass('yv-v-selected');
    await expect(secondSelectedVerse).toHaveClass('yv-v-selected');
    await expect(dialog).toBeInTheDocument();
    await waitFor(() => {
      const reanchoredRect = dialog.getBoundingClientRect();
      const movedInline = Math.abs(reanchoredRect.left - firstDialogRect.left) > 8;
      const movedBlock = Math.abs(reanchoredRect.top - firstDialogRect.top) > 8;
      void expect(movedInline || movedBlock).toBe(true);
    });
    await userEvent.click(secondSelectedVerseLabel);
    await expect(firstVerse).toHaveClass('yv-v-selected');
    await expect(secondSelectedVerse).not.toHaveClass('yv-v-selected');
    await userEvent.click(secondSelectedVerseLabel);

    await userEvent.pointer({ keys: '[MouseLeft>]', target: outsideControl });
    await waitFor(() => expect(dialog).not.toBeInTheDocument(), { timeout: 10000 });
    await expect(firstVerse).not.toHaveClass('yv-v-selected');
    await expect(secondSelectedVerse).not.toHaveClass('yv-v-selected');
    await userEvent.pointer({ keys: '[/MouseLeft]', target: outsideControl });
    await expect(ownerDocument.activeElement).toBe(outsideControl);

    // Touch outside events are deferred until click: the original pointerdown's
    // composed path is already empty when Radix asks whether to dismiss.
    const touchUser = userEvent.setup({ document: ownerDocument });
    await touchUser.pointer({ keys: '[TouchA]', target: firstVerse });
    dialog = await reader.findByRole('dialog');
    await waitFor(() => expect(dialog.style.animation).not.toBe('none'));
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const touchDialogRect = dialog.getBoundingClientRect();
    await touchUser.pointer({ keys: '[TouchA]', target: secondSelectedVerseLabel });
    await expect(firstVerse).toHaveClass('yv-v-selected');
    await expect(secondSelectedVerse).toHaveClass('yv-v-selected');
    await expect(dialog).toHaveAttribute('data-state', 'open');
    await waitFor(() => {
      const reanchoredRect = dialog.getBoundingClientRect();
      const movedInline = Math.abs(reanchoredRect.left - touchDialogRect.left) > 8;
      const movedBlock = Math.abs(reanchoredRect.top - touchDialogRect.top) > 8;
      void expect(movedInline || movedBlock).toBe(true);
    });
    await touchUser.pointer({ keys: '[TouchA>]', target: outsideControl });
    await expect(dialog).toHaveAttribute('data-state', 'open');
    await touchUser.pointer({ keys: '[/TouchA]', target: outsideControl });
    await waitFor(() => expect(dialog).not.toBeInTheDocument(), { timeout: 10000 });
    await expect(firstVerse).not.toHaveClass('yv-v-selected');
    await expect(secondSelectedVerse).not.toHaveClass('yv-v-selected');
    await expect(ownerDocument.activeElement).toBe(outsideControl);
  },
};

const LONG_VERSE_ACTION_LABEL =
  'Add these selected verses to the collection of passages for tomorrow’s reading discussion';

export const CustomVerseActions: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-fresh-process'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    background: 'dark',
    highlights: [{ version_id: 111, passage_id: 'JHN.1.1', color: 'ffec5b' }],
    getVerseIndicator: ({ passageId }) =>
      passageId === 'JHN.1.1'
        ? { label: 'Open marker for John 1:1', style: { backgroundColor: 'rgb(222, 172, 255)' } }
        : undefined,
    onVerseIndicatorPress: fn(),
    verseActionItems: [
      'share',
      {
        id: 'mark',
        label: 'Mark verses',
        icon: (
          <span aria-hidden="true" data-testid="mark-icon">
            ★
          </span>
        ),
        onSelect: fn(),
      },
      'copy',
    ],
  },
  render: function ConfigurableActions(args) {
    const [omittedAction, setOmittedAction] = useState<'copy' | 'share'>();
    const [editingNote, setEditingNote] = useState(false);
    const configuredItems: BibleReaderRootProps['verseActionItems'] = omittedAction
      ? [
          omittedAction === 'copy' ? 'share' : 'copy',
          'highlights',
          ...(args.verseActionItems?.slice(1, 2) ?? []),
          { id: 'compare', label: 'Compare selected translations', icon: '⇄', onSelect: fn() },
          { id: 'collect', label: LONG_VERSE_ACTION_LABEL, icon: '+', onSelect: fn() },
        ]
      : [
          ...(args.verseActionItems ?? []),
          { id: 'edit-note', label: 'Edit note', icon: '+', onSelect: () => setEditingNote(true) },
        ];
    return (
      <div className="yv:flex yv:h-screen yv:flex-col">
        <div>
          <button type="button" onClick={() => setOmittedAction('copy')}>
            Omit Copy
          </button>
          <button type="button" onClick={() => setOmittedAction('share')}>
            Omit Share
          </button>
          {editingNote && (
            <label>
              Note
              <input autoFocus />
            </label>
          )}
        </div>
        <div className="yv:min-h-0 yv:flex-1">
          <BibleReader.Root {...args} verseActionItems={configuredItems}>
            <BibleReader.Content />
          </BibleReader.Root>
        </div>
      </div>
    );
  },
  play: async ({ args, canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const [first, third] = await waitFor(
      () => {
        const first = root.querySelector<HTMLElement>('.yv-v[v="1"]');
        const third = root.querySelector<HTMLElement>('.yv-v[v="3"]');
        if (!first || !third) throw new Error('Reader verses not rendered');
        return [first, third];
      },
      { timeout: 10000 },
    );
    const thirdLabel = third.querySelector<HTMLElement>('.yv-vlbl');
    if (!thirdLabel) throw new Error('Unmarked verse number not rendered');
    await expect(thirdLabel).toBeVisible();
    await expect(thirdLabel).toHaveTextContent('3');
    await expect(within(thirdLabel).queryByRole('button')).toBeNull();
    await clickStoryElement(thirdLabel);
    await userEvent.click(first);
    const overlay = await getReaderOverlay(root);
    const dialog = await overlay.findByRole('dialog', { name: 'Verse actions' });
    const indicator = within(first).getByRole('button', { name: 'Open marker for John 1:1' });
    const visibleMark = indicator.parentElement?.querySelector(
      '[data-slot="verse-indicator-mark"]',
    );
    if (!visibleMark) throw new Error('Verse number marker not rendered');
    await expect(indicator.closest('[data-yv-theme="dark"]')).toBeInTheDocument();
    await waitFor(() => expect(getBackgroundColorChannels(first)).toEqual([65, 62, 33, 255]));
    await expect(visibleMark).toBeVisible();
    await expect(getComputedStyle(visibleMark).backgroundColor).toBe('rgb(222, 172, 255)');
    await userEvent.click(indicator);
    await expect(args.onVerseIndicatorPress).toHaveBeenCalledTimes(1);
    await expect(args.onVerseIndicatorPress).toHaveBeenCalledWith({
      versionId: 111,
      passageId: 'JHN.1.1',
    });
    await expect(first).toHaveClass('yv-v-selected');
    await expect(third).toHaveClass('yv-v-selected');
    await expect(dialog).toHaveAttribute('data-state', 'open');
    const actions = within(dialog);
    const mark = actions.getByRole('button', { name: 'Mark verses' });
    await expect(actions.getAllByRole('button')).toEqual([
      actions.getByRole('button', { name: 'Share' }),
      mark,
      actions.getByRole('button', { name: 'Copy' }),
      actions.getByRole('button', { name: 'Edit note' }),
    ]);
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    await waitFor(() => expect(within(mark).getByTestId('mark-icon')).toBeVisible());
    dialog.style.animationDuration = '1s';
    if (__YV_STORYBOOK_VITEST__) {
      const { userEvent: browserUserEvent } = await import('vitest/browser');
      await browserUserEvent.dblClick(mark);
    } else {
      await userEvent.dblClick(mark);
    }
    await expect(dialog).toHaveAttribute('data-state', 'closed');
    await expect(mark).toBeInTheDocument();
    const item = args.verseActionItems?.[1];
    if (!item || isBuiltInVerseAction(item)) {
      throw new Error('Custom action fixture missing');
    }
    await expect(item.onSelect).toHaveBeenCalledTimes(1);
    await expect(item.onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        versionId: 111,
        verses: [1, 3],
        passageIds: ['JHN.1.1', 'JHN.1.3'],
      }),
    );
    await expect(first).not.toHaveClass('yv-v-selected');
    await expect(third).not.toHaveClass('yv-v-selected');
    await waitFor(() => expect(dialog).not.toBeInTheDocument(), { timeout: 5000 });

    const browser = __YV_STORYBOOK_VITEST__ ? await import('vitest/browser') : undefined;
    const host = within(canvasElement);
    const prior = host.getByRole('button', { name: 'Omit Copy' });
    prior.focus();
    await userEvent.click(third);
    const noteActions = await overlay.findByRole('dialog', { name: 'Verse actions' });
    const editNote = within(noteActions).getByRole('button', { name: 'Edit note' });
    editNote.focus();
    await (browser?.userEvent ?? userEvent).keyboard('{Enter}');
    const note = await host.findByRole('textbox', { name: 'Note' });
    await waitFor(() => expect(noteActions).not.toBeInTheDocument());
    await expect(third).not.toHaveClass('yv-v-selected');
    await verifyNativeBrowserKey('Remember this', async () => {
      await expect(note).toHaveFocus();
      await expect(note).toHaveValue('Remember this');
    });

    const page = browser?.server.provider === 'playwright' ? browser.page : undefined;
    const { innerWidth, innerHeight } = window;
    await page?.viewport(320, 640);
    try {
      for (const [omitted, retained] of [
        ['Copy', 'Share'],
        ['Share', 'Copy'],
      ] as const) {
        await userEvent.click(
          within(canvasElement).getByRole('button', { name: `Omit ${omitted}` }),
        );
        await userEvent.click(first);
        const configured = await overlay.findByRole('dialog', { name: 'Verse actions' });
        const queries = within(configured);
        const firstAction = queries.getByRole('button', { name: retained });
        const swatches = queries.getByRole('group', { name: 'Highlight colors' });
        const lastAction = queries.getByRole('button', { name: LONG_VERSE_ACTION_LABEL });
        await expect(queries.queryByRole('button', { name: omitted })).toBeNull();
        await expect(queries.getAllByRole('button')).toEqual([
          firstAction,
          ...within(swatches).getAllByRole('button'),
          queries.getByRole('button', { name: 'Mark verses' }),
          queries.getByRole('button', { name: 'Compare selected translations' }),
          lastAction,
        ]);
        if (page) {
          await Promise.all(configured.getAnimations().map((animation) => animation.finished));
          firstAction.focus();
          await expect(lastAction.getBoundingClientRect().right).toBeGreaterThan(320);
          await verifyNativeBrowserKey('{Shift>}{Tab}{/Shift}', async () => {
            await waitFor(() => expect(root.activeElement).toBe(lastAction));
            const bounds = lastAction.getBoundingClientRect();
            await expect(bounds.left).toBeGreaterThanOrEqual(0);
            await expect(bounds.right).toBeLessThanOrEqual(320);
          });
        }
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(configured).not.toBeInTheDocument(), { timeout: 5000 });
      }
    } finally {
      await page?.viewport(innerWidth, innerHeight);
    }
  },
};

export const HostileCssConstrainedLayout: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-fresh-process'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    background: 'dark',
    fontFamily: INTER_FONT,
    fontSize: 18,
    onFontFamilyChange: fn(),
    onFontSizeChange: fn(),
    onChangeLineSpacing: fn(),
    scriptureDirection: 'ltr',
  },
  globals: {
    interfaceDirection: 'rtl',
    locale: 'en',
  },
  render: (args) => (
    <div data-testid="hostile-reader-layout" style={{ blockSize: 520, inlineSize: 390 }}>
      <style>{`
        [data-testid='hostile-reader-layout'] * { all: unset !important; color: rgb(255 0 0) !important; }
        [data-testid='consumer-reader-child'] { position: fixed !important; inline-size: 9999px !important; }
      `}</style>
      <BibleReader.Root {...args}>
        <p data-testid="consumer-reader-child">Consumer child</p>
        <BibleReader.Toolbar />
        <BibleReader.Content />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const renderer = await waitFor(
      () => {
        const element = root.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]');
        if (!element) throw new Error('reader scripture not mounted');
        return element;
      },
      { timeout: 10000 },
    );
    const { body, consumerChild, scroller, toolbar } = await waitFor(() => {
      const body = root.querySelector<HTMLElement>(
        '[data-yv-shadow-content-wrapper] > [data-yv-sdk]',
      );
      const consumerChild = root.querySelector<HTMLElement>(
        '[data-testid="consumer-reader-child"]',
      );
      const scroller = root.querySelector<HTMLElement>('main');
      const toolbar = root.querySelector<HTMLElement>('section');
      if (!body || !consumerChild || !scroller || !toolbar) {
        throw new Error('reader layout evidence not rendered');
      }
      return { body, consumerChild, scroller, toolbar };
    });

    await expect(canvasElement.querySelector('[data-testid="consumer-reader-child"]')).toBeNull();
    await expect(body).toHaveAttribute('data-yv-theme', 'dark');
    await expect(body).toHaveAttribute('dir', 'rtl');
    await expect(renderer).toHaveAttribute('dir', 'ltr');
    await expect(getComputedStyle(renderer).fontFamily).toContain('Inter');
    await waitFor(async () => {
      await expect(getComputedStyle(renderer).fontSize).toBe('18px');
    });
    await expect(getComputedStyle(scroller).overflowY).toBe('auto');
    await expect(getComputedStyle(consumerChild).color).not.toBe('rgb(255, 0, 0)');
    await expect(consumerChild.getBoundingClientRect().width).toBeLessThanOrEqual(390);
    await expect(toolbar.getBoundingClientRect().width).toBeLessThanOrEqual(390);
  },
};

async function openReaderHighlightAuthDialog(canvasElement: HTMLElement) {
  const root = await waitForShadowRoot(canvasElement);
  const verse = await waitFor(() => {
    const element = root.querySelector<HTMLElement>('.yv-v[v="1"]');
    if (!element) throw new Error('highlight-auth verse not rendered');
    return element;
  });
  await userEvent.click(verse);
  const overlay = await waitFor(() => {
    const element = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
    if (!element) throw new Error('reader auth overlay not mounted');
    return element;
  });
  const overlays = within(overlay);
  const verseActions = await overlays.findByRole('dialog', { name: 'Verse actions' });
  const colors = await overlays.findByRole('group', { name: 'Highlight colors' });
  const apply = Array.from(colors.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
    /^(Add \w+|Apply) highlight$/.test(button.getAttribute('aria-label') ?? ''),
  );
  if (!apply) throw new Error('highlight apply control not rendered');
  await waitFor(() => expect(root.activeElement).toBe(verseActions));
  await userEvent.click(apply);
  // Exercise the full close/reopen path instead of reusing the exiting popover DOM.
  await waitFor(() => expect(apply.isConnected).toBe(false), { timeout: 5_000 });
  return { overlays, root };
}

export const SignedOutHighlightAuthOwnership: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-fresh-process'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
  },
  render: (args) => (
    <div className="yv:h-screen yv:bg-background">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { overlays, root } = await openReaderHighlightAuthDialog(canvasElement);
    const yes = await overlays.findByRole('button', { name: 'Yes Please' });
    const dialog = yes.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error('sign-in dialog not rendered');
    await expect(dialog.getRootNode()).toBe(root);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(overlays.queryByRole('button', { name: 'Yes Please' })).toBeNull());
    // The shared local overlay stays mounted because the verse-actions dialog
    // remains open underneath the dismissed auth dialog.
    const verseActions = overlays.getByRole('dialog', { name: 'Verse actions' });
    await expect(verseActions).toBeInTheDocument();
    await waitFor(() => expect(verseActions.contains(root.activeElement)).toBe(true));
  },
};

function SignedInPermissionReader(args: BibleReaderRootProps) {
  const [userInfo] = useState(
    () =>
      new YouVersionUserInfo({
        id: 'mock-user-id',
        name: 'Test User',
        email: 'test@example.com',
      }),
  );

  return (
    <YouVersionAuthContext.Provider
      value={{ userInfo, setUserInfo: fn(), isLoading: false, error: null }}
    >
      <div className="yv:h-screen yv:bg-background">
        <BibleReader.Root {...args}>
          <BibleReader.Content />
          <BibleReader.Toolbar />
        </BibleReader.Root>
      </div>
    </YouVersionAuthContext.Provider>
  );
}

const signedInReaderHandlers = [
  http.get('*/v1/highlights', () => HttpResponse.json({ data: [], next_page_token: null })),
  ...globalHandlers,
];

export const SignedInReaderOverlayOwnership: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-fresh-process'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
  },
  parameters: { msw: { handlers: signedInReaderHandlers } },
  render: (args) => <SignedInPermissionReader {...args} />,
  play: async ({ canvasElement }) => {
    await setupAuthenticatedUser();
    YouVersionPlatformConfiguration.clearGrantedPermissions();
    const { root: readerRoot, reader } = await getReaderStory(canvasElement);
    const avatarTrigger = await reader.findByTestId('user-menu-trigger');
    const avatar = avatarTrigger.querySelector<HTMLElement>('[data-slot="avatar"]');
    await expect(avatar).toBeInTheDocument();
    await expect(avatar?.getRootNode()).toBe(readerRoot);
    await expect(readerRoot.querySelector('[data-yv-shadow-host]')).toBeNull();

    await userEvent.click(avatarTrigger);
    const readerOverlays = await getReaderOverlay(readerRoot);
    await expect(
      await readerOverlays.findByRole('dialog', { name: 'Sign out' }),
    ).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(readerOverlays.queryByRole('dialog', { name: 'Sign out' })).toBeNull(),
    );
    await expect(readerRoot.activeElement).toBe(avatarTrigger);

    const { root: versionRoot, trigger: versionTrigger } = await getPickerQueries(
      canvasElement,
      'Change Bible version',
    );
    await userEvent.click(versionTrigger);
    const versionCanvas = await getPickerOverlay(versionRoot);
    const versionDialog = await versionCanvas.findByRole('dialog');
    await waitFor(async () => {
      await expect(versionRoot.activeElement).toBe(versionDialog);
    });
    await userEvent.click(versionCanvas.getByRole('button', { name: 'Close' }));
    await waitFor(async () => {
      await expect(versionCanvas.queryByRole('dialog')).toBeNull();
      await expect(versionRoot.activeElement).toBe(versionTrigger);
    });

    const { overlays, root } = await openReaderHighlightAuthDialog(canvasElement);
    const continueButton = await overlays.findByRole('button', { name: 'Continue' });
    const dialog = continueButton.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error('permission dialog not rendered');
    await expect(dialog.getRootNode()).toBe(root);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(overlays.queryByRole('button', { name: 'Continue' })).toBeNull());
    // The reader-owned overlay container still serves the open verse-actions dialog.
    const verseActions = overlays.getByRole('dialog', { name: 'Verse actions' });
    await expect(verseActions).toBeInTheDocument();
    await waitFor(() => expect(verseActions.contains(root.activeElement)).toBe(true));
  },
};

const rtlPassage = {
  id: 'JHN.1',
  content:
    '<div dir="rtl"><div class="s1">الكلمة</div><div class="p"><span class="v" v="1">1</span>في البدء كان الكلمة، والكلمة كان عند الله.<span class="yv-n f"><span class="ft">حاشية عربية.</span></span></div><div class="q1">وهذا سطر شعري بمسافة بادئة من البداية المنطقية.</div><table><tbody><tr><td>العمود الأول</td><td>العمود الثاني</td></tr></tbody></table></div>',
  reference: 'يوحنا 1',
};

const conflictingRootDirectionPassage = {
  id: 'JHN.1',
  content:
    '<div dir="rtl" data-passage-root><div class="p"><span class="v" v="1">1</span>In the beginning was the Word. <span dir="rtl" data-bidi-island>في البدء</span></div><table><tbody><tr><td>First column</td><td>Second column</td></tr></tbody></table></div>',
  reference: 'John 1',
};

/**
 * Scripture derives RTL from the deterministic passage fixture while the
 * provider keeps the reader interface LTR. This verifies the two direction
 * domains do not leak into each other in Chromium.
 */
export const RtlScriptureWithLtrChrome: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
  },
  globals: {
    interfaceDirection: 'ltr',
    locale: 'en',
  },
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/bibles/111/passages/JHN.1', () => HttpResponse.json(rtlPassage)),
        ...globalHandlers,
      ],
    },
  },
  render: (args) => (
    <div className="yv:h-screen yv:bg-background">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    await waitFor(async () => {
      const renderer = root.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]');
      await expect(renderer).toHaveAttribute('dir', 'rtl');
      await expect(renderer?.textContent).toContain('في البدء');
    });

    const renderer = root.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]')!;
    const poetry = renderer.querySelector<HTMLElement>('.q1')!;
    const table = renderer.querySelector('table');
    const rendererStyle = getComputedStyle(renderer);
    const poetryStyle = getComputedStyle(poetry);
    await expect(rendererStyle.textAlign).toBe('start');
    await expect(Number.parseFloat(poetryStyle.paddingRight)).toBeGreaterThan(0);
    await expect(poetryStyle.paddingLeft).toBe('0px');
    await expect(table).toBeInTheDocument();
    const heading = root.querySelector('h1')!;
    await expect(heading).toHaveAttribute('dir', 'rtl');
    await waitFor(async () => {
      await expect(heading.querySelectorAll('bdi[dir="auto"]')).toHaveLength(2);
    });

    await userEvent.click(reader.getByRole('button', { name: /footnote/i }));
    const overlays = await getReaderOverlay(root);
    await waitFor(async () => {
      const dialog = await overlays.findByRole('dialog');
      await expect(dialog).toHaveAttribute('dir', 'ltr');
      await expect(dialog.querySelector('[data-yv-sdk]')).toHaveAttribute('dir', 'rtl');
      await expect(await overlays.findByText('حاشية عربية.')).toBeInTheDocument();
    });
    await userEvent.click(overlays.getByRole('button', { name: /close/i }));

    await userEvent.click(reader.getByRole('button', { name: /settings/i }));
    await waitFor(async () => {
      const settings = await overlays.findByText('Reader Settings');
      await expect(settings.closest('[role="dialog"]')).toHaveAttribute('dir', 'ltr');
    });
  },
};

/** Arabic UI and Arabic Scripture keep both domains RTL. */
export const ArabicInterfaceAndScripture: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
  },
  globals: {
    interfaceDirection: 'rtl',
    locale: 'ar',
  },
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/bibles/111/passages/JHN.1', () => HttpResponse.json(rtlPassage)),
        ...globalHandlers,
      ],
    },
  },
  render: (args) => (
    <div className="yv:h-screen yv:bg-background">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root } = await getReaderStory(canvasElement);
    await waitFor(async () => {
      await expect(root.querySelector('[data-yv-sdk][dir="rtl"]')).toBeInTheDocument();
      await expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toHaveAttribute(
        'dir',
        'rtl',
      );
    });
  },
};

/** Arabic interface geometry remains RTL around explicitly LTR English Scripture. */
export const ArabicInterfaceWithEnglishScripture: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    scriptureDirection: 'ltr',
  },
  globals: {
    interfaceDirection: 'rtl',
    locale: 'ar',
  },
  parameters: {
    msw: {
      handlers: [
        http.get('*/v1/bibles/111/passages/JHN.1', () =>
          HttpResponse.json(conflictingRootDirectionPassage),
        ),
        ...globalHandlers,
      ],
    },
  },
  render: (args) => (
    <div className="yv:h-screen yv:bg-background">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root } = await getReaderStory(canvasElement);
    const renderer = await waitFor(async () => {
      await expect(root.querySelector('[data-yv-sdk][dir="rtl"]')).toBeInTheDocument();
      const element = root.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]');
      await expect(element).toHaveAttribute('dir', 'ltr');
      return element!;
    });

    const passageRoot = renderer.querySelector<HTMLElement>('[data-passage-root]')!;
    const table = passageRoot.querySelector('table')!;
    const bidiIsland = passageRoot.querySelector<HTMLElement>('[data-bidi-island]')!;
    await expect(passageRoot).toHaveAttribute('dir', 'ltr');
    await expect(getComputedStyle(table).direction).toBe('ltr');
    await expect(getComputedStyle(bidiIsland).direction).toBe('rtl');
  },
};

/**
 * English labels with forced RTL make geometry assertions stable and prove
 * direction does not depend on translated copy. The 390px host exercises the
 * reader's narrow composition while the browser project covers desktop width.
 */
export const ForcedRtlChromeGeometry: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    scriptureDirection: 'ltr',
  },
  globals: {
    interfaceDirection: 'rtl',
    locale: 'en',
  },
  render: (args) => (
    // The wrapper sits outside the Reader shadow root and its utility styles.
    <div style={{ blockSize: '100dvh', inlineSize: 390 }}>
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    await expect(reader.getByRole('main').getBoundingClientRect().width).toBe(390);
    const {
      root: chapterRoot,
      picker: chapterPicker,
      trigger: chapter,
    } = await getPickerQueries(canvasElement, 'Change Bible book and chapter');
    const previous = chapterPicker.getByRole('button', { name: 'Previous chapter' });
    const next = chapterPicker.getByRole('button', { name: 'Next chapter' });
    const renderer = await waitFor(async () => {
      const element = root.querySelector('[data-slot="yv-bible-renderer"]');
      await expect(element).toBeInTheDocument();
      return element;
    });

    await expect(renderer).toHaveAttribute('dir', 'ltr');
    await expect(root.querySelector('h1')).toHaveAttribute('dir', 'ltr');
    await expect(previous.getBoundingClientRect().left).toBeGreaterThan(
      chapter.getBoundingClientRect().left,
    );
    await expect(chapter.getBoundingClientRect().left).toBeGreaterThan(
      next.getBoundingClientRect().left,
    );

    await waitFor(async () => {
      await expect(chapter).toBeEnabled();
    });
    await userEvent.click(chapter);
    const chapterCanvas = await getPickerOverlay(chapterRoot);
    const chapterDialog = chapterCanvas.getByRole('dialog');
    const intro = chapterCanvas.getByTestId('intro-chapter-button');
    const chapterOne = chapterCanvas.getByRole('button', { name: '1' });
    const chapterTwo = chapterCanvas.getByRole('button', { name: '2' });
    await expect(chapterDialog).toHaveAttribute('dir', 'rtl');
    await expect(intro.getBoundingClientRect().left).toBeGreaterThan(
      chapterOne.getBoundingClientRect().left,
    );
    await expect(chapterOne.getBoundingClientRect().left).toBeGreaterThan(
      chapterTwo.getBoundingClientRect().left,
    );
    const chapterSearch = chapterCanvas.getByPlaceholderText('Search');
    await expect(chapterSearch).toHaveAttribute('dir', 'auto');
    const chapterSearchIcon = chapterSearch
      .closest('[data-slot="input-group"]')
      ?.querySelector('svg');
    await expect(chapterSearchIcon?.getBoundingClientRect().left ?? 0).toBeGreaterThan(
      chapterSearch.getBoundingClientRect().left,
    );

    await userEvent.click(chapterCanvas.getByRole('button', { name: 'Close' }));
    await waitFor(async () => {
      await expect(chapterCanvas.queryByRole('dialog')).toBeNull();
    });
    const { root: versionRoot, trigger: versionTrigger } = await getPickerQueries(
      canvasElement,
      'Change Bible version',
    );
    await userEvent.click(versionTrigger);
    const versionCanvas = await getPickerOverlay(versionRoot);
    const firstVersion = versionCanvas.getAllByRole('listitem')[0]!;
    const tile = firstVersion.querySelector('[data-slot="item-media"]')!;
    const label = firstVersion.querySelector('[data-slot="item-content"]')!;
    await expect(tile.getBoundingClientRect().left).toBeGreaterThan(
      label.getBoundingClientRect().left,
    );
    await expect(firstVersion.querySelector('bdi')).toHaveAttribute('dir', 'auto');
    await expect(
      versionCanvas.getByRole('textbox', { name: i18n.t('searchVersions') }),
    ).toHaveAttribute('dir', 'auto');

    await userEvent.click(versionCanvas.getByRole('button', { name: 'Close' }));
    await userEvent.click(reader.getByRole('button', { name: 'Settings' }));
    const settingsDialog = await (await getReaderOverlay(root)).findByRole('dialog');
    const settingsCanvas = within(settingsDialog);
    const decrease = settingsCanvas.getByTestId('decrease-font-size');
    const increase = settingsCanvas.getByTestId('increase-font-size');
    await expect(decrease.getBoundingClientRect().left).toBeGreaterThan(
      increase.getBoundingClientRect().left,
    );
    await expect(getComputedStyle(decrease).borderStartStartRadius).not.toBe('0px');
    await expect(getComputedStyle(increase).borderStartEndRadius).not.toBe('0px');
  },
};

/**
 * The highlight action bar is intentionally narrow so Chromium must clip its
 * swatches. Its RTL portal direction drives geometry-based fade placement.
 */
export const RtlActionOverflow: Story = {
  tags: ['integration'],
  globals: {
    interfaceDirection: 'rtl',
    locale: 'en',
  },
  render: () => (
    <VerseActionPopover
      open
      onOpenChange={fn()}
      activeHighlights={new Set()}
      selectedVerses={[]}
      highlightedVerses={{}}
      onHighlight={fn()}
      onClearHighlight={fn()}
      onCopy={fn()}
      onShare={fn()}
    />
  ),
  play: async () => {
    const dialog = await screen.findByRole('dialog');
    dialog.style.width = '260px';
    const swatchRow = screen.getByRole('group', { name: /highlight colors/i });

    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    // ResizeObserver updates the fade after the constrained row has laid out.
    await waitFor(async () => {
      await expect(dialog).toHaveAttribute('dir', 'rtl');
      await expect(dialog.offsetWidth).toBeLessThanOrEqual(260);
      await expect(swatchRow.scrollWidth).toBeGreaterThan(swatchRow.clientWidth);
      await expect(swatchRow.style.maskImage).toContain('transparent 0');
      await expect(swatchRow.style.maskImage).not.toContain('transparent 100%');
    });

    const last = swatchRow.lastElementChild!;
    await expect(getComputedStyle(swatchRow).scrollbarWidth).toBe('none');
    await expect(getComputedStyle(swatchRow).overflowX).toBe('auto');
    last.scrollIntoView({ inline: 'center', block: 'nearest' });
    await waitFor(async () => {
      const row = swatchRow.getBoundingClientRect();
      const swatch = last.getBoundingClientRect();
      await expect(swatch.left).toBeGreaterThanOrEqual(row.left - 1);
      await expect(swatch.right).toBeLessThanOrEqual(row.right + 1);
      await expect(swatchRow.style.maskImage).toContain('transparent 100%');
      await expect(swatchRow.style.maskImage).not.toContain('transparent 0');
    });
  },
};

export const NarrowLocalizedActions: Story = {
  tags: ['integration'],
  parameters: {
    locale: 'ru',
    msw: {
      handlers: [
        // Exercise the wider fallback labels while Inter is unavailable.
        http.get('https://fonts.googleapis.com/*', () =>
          HttpResponse.text('', { headers: { 'Content-Type': 'text/css' } }),
        ),
        ...globalHandlers,
      ],
    },
  },
  render: function LocalizedActions() {
    const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
    return (
      <>
        <div
          ref={setAnchor}
          data-testid="verse-anchor"
          style={{ position: 'fixed', inset: '0 0 auto', height: '1rem' }}
        />
        {anchor && (
          <VerseActionPopover
            anchorElement={anchor}
            open
            onOpenChange={fn()}
            activeHighlights={new Set()}
            onHighlight={fn()}
            onClearHighlight={fn()}
            onSave={fn()}
            onCopy={fn()}
            onShare={fn()}
          />
        )}
      </>
    );
  },
  play: async () => {
    const dialog = await screen.findByRole('dialog');
    const browser = __YV_STORYBOOK_VITEST__ ? await import('vitest/browser') : undefined;
    const page = browser?.server.provider === 'playwright' ? browser.page : undefined;
    const { innerWidth, innerHeight } = window;
    const root = document.documentElement;
    const originalFontSize = root.style.fontSize;
    if (page) await page.viewport(320, 640);
    else dialog.style.width = '296px';
    try {
      await document.fonts.ready;
      await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
      const colors = within(dialog).getByRole('group');
      const actions = within(dialog)
        .getAllByRole('button')
        .filter((button) => !colors.contains(button));
      await expect(actions).toHaveLength(3);
      const menu = dialog.getBoundingClientRect();
      await expect(menu.left).toBeGreaterThanOrEqual(0);
      await expect(menu.right).toBeLessThanOrEqual(window.innerWidth);
      const actionRowTop = actions[0]!.getBoundingClientRect().top;
      await expect(actionRowTop).toBeGreaterThanOrEqual(colors.getBoundingClientRect().bottom);
      for (const action of actions) {
        const bounds = action.getBoundingClientRect();
        await expect(bounds.top).toBeCloseTo(actionRowTop, 1);
        await expect(bounds.left).toBeGreaterThanOrEqual(menu.left);
        await expect(bounds.right).toBeLessThanOrEqual(menu.right);
        const label = within(action).getByText(action.getAttribute('aria-label')!);
        const range = document.createRange();
        range.selectNodeContents(label);
        await expect(range.getClientRects()).toHaveLength(1);
      }
      await checkSwatchHover(colors);

      // At 250% text size, the buttons cannot share one line. A clipped
      // button still has a layout box, so check its actual hit area.
      if (!page || !browser) return;
      await page.viewport(320, 480);
      root.style.fontSize = '40px';
      const anchor = screen.getByTestId('verse-anchor');
      // Nine 40px lines leave only 60px above and below the verse.
      // One more line makes Radix flip the menu above the verse.
      for (const { height, top, side } of [
        { height: '1rem', top: '0', side: 'bottom' },
        { height: '9rem', top: '60px', side: 'bottom' },
        { height: '10rem', top: '60px', side: 'top' },
      ]) {
        anchor.style.height = height;
        anchor.style.top = top;
        await waitFor(async () => {
          const bounds = dialog.getBoundingClientRect();
          await expect(bounds.top).toBeGreaterThanOrEqual(0);
          await expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight);
          await expect(dialog).toHaveAttribute('data-side', side);
          if (height !== '1rem') {
            const verse = anchor.getBoundingClientRect();
            // Wait for Radix to resize the previous menu before tabbing.
            const edge = side === 'bottom' ? bounds.top : bounds.bottom;
            await expect(edge).toBeGreaterThan(verse.top);
            await expect(edge).toBeLessThan(verse.bottom);
          }
        });
        within(colors).getAllByRole('button').at(-1)!.focus();
        for (const action of actions) {
          await browser.userEvent.keyboard('{Tab}');
          await expect(action).toHaveFocus();
          await waitFor(async () => {
            const bounds = action.getBoundingClientRect();
            const enlargedMenu = dialog.getBoundingClientRect();
            await expect(bounds.left).toBeGreaterThanOrEqual(enlargedMenu.left);
            await expect(bounds.right).toBeLessThanOrEqual(enlargedMenu.right);
            await expect(bounds.top).toBeGreaterThanOrEqual(enlargedMenu.top);
            await expect(bounds.bottom).toBeLessThanOrEqual(enlargedMenu.bottom);
            await expect(bounds.top).toBeGreaterThanOrEqual(0);
            await expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight);
            await expectButtonEdgesHitTestable(action, bounds);
          });
          await browser.userEvent.click(action);
        }
      }
    } finally {
      root.style.fontSize = originalFontSize;
      await page?.viewport(innerWidth, innerHeight);
    }
  },
};

function EnterExitProbe() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(false)}>
        Close actions
      </button>
      <VerseActionPopover
        open={open}
        onOpenChange={setOpen}
        activeHighlights={new Set()}
        selectedVerses={[]}
        highlightedVerses={{}}
        highlightsEnabled={open}
        onHighlight={fn()}
        onClearHighlight={fn()}
        onCopy={fn()}
        onShare={fn()}
      />
    </>
  );
}

export const EnterAndExitMotion: Story = {
  tags: ['integration'],
  render: () => <EnterExitProbe />,
  play: async () => {
    const dialog = await screen.findByRole('dialog');
    const colors = within(dialog).getByRole('group');
    const controls = [
      colors,
      within(dialog).getByRole('button', { name: 'Copy' }),
      within(dialog).getByRole('button', { name: 'Share' }),
    ];
    // Freeze both animations so assertions don't race Radix unmounting the menu.
    dialog.style.animationPlayState = 'paused';
    const style = getComputedStyle(dialog);
    await expect(style.animationDuration).toBe('0.18s');
    await expect(style.animationTimingFunction).toBe('cubic-bezier(0.16, 1, 0.3, 1)');

    async function sampleMotion(positions?: DOMRect[]) {
      const [animation] = dialog.getAnimations();
      if (!animation?.effect) throw new Error('Missing menu animation');
      const midpoint = Number(animation.effect.getComputedTiming().endTime) / 2;
      await checkMotionPreferences(async (reduced) => {
        animation.currentTime = midpoint;
        const transform = new DOMMatrixReadOnly(style.transform);
        await expect(Number(style.opacity)).toBeGreaterThan(0);
        await expect(Number(style.opacity)).toBeLessThan(1);
        if (reduced) {
          await expect(transform.isIdentity).toBe(true);
        } else {
          await expect(transform.a).toBeLessThan(1);
          if (!positions) await expect(transform.f).not.toBe(0);
        }
        if (positions) {
          // Compare mid-fade when stationary, or before the intentional exit zoom.
          if (!reduced) animation.currentTime = 0;
          for (const [index, control] of controls.entries()) {
            await expect(dialog).toContainElement(control);
            await expect(control.closest('[inert]')).not.toBeNull();
            await expect(control.getBoundingClientRect().toJSON()).toEqual(
              positions[index]!.toJSON(),
            );
          }
        }
      });
      return animation;
    }

    const entrance = await sampleMotion();
    entrance.finish();
    const positions = controls.map((control) => control.getBoundingClientRect());
    await userEvent.click(screen.getByRole('button', { name: 'Close actions' }));
    await expect(dialog).toHaveAttribute('data-state', 'closed');
    await expect(style.animationDuration).toBe('0.15s');
    await expect(style.animationTimingFunction).toBe('ease');
    const exit = await sampleMotion(positions);
    exit.finish();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  },
};

/**
 * Dark theme
 */
export const DarkTheme: Story = {
  args: {
    defaultVersionId: 111,
    fontSize: 16,
    lineSpacing: 1.7,
    fontFamily: INTER_FONT,
    showVerseNumbers: true,
  },
  globals: {
    theme: 'dark',
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
};

/**
 * Custom styling with larger font and increased line height
 */
export const CustomStyling: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    fontSize: 18,
    lineSpacing: 2.0,
    fontFamily: UNTITLED_SERIF_FONT,
    showVerseNumbers: false,
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Toolbar border="bottom" />
        <BibleReader.Content />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    await expect(localStorage.getItem('youversion-platform:reader:font-size')).toBe('18');
  },
};

export const FontSizeOutOfRange: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    fontSize: 28,
    lineSpacing: 2.0,
    fontFamily: UNTITLED_SERIF_FONT,
    showVerseNumbers: false,
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Toolbar border="bottom" />
        <BibleReader.Content />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    await expect(localStorage.getItem('youversion-platform:reader:font-size')).toBe('16');
  },
};

export const RealAPI: Story = {
  args: {
    defaultVersionId: 111,
  },
  parameters: {
    msw: {
      handlers: null,
    },
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
};

export const FootnotesPersistAfterFontSizeChange: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const getFootnoteButtons = () => root.querySelectorAll('[data-verse-footnote] button');

    await waitFor(
      async () => {
        const footnoteButtons = getFootnoteButtons();
        await expect(footnoteButtons.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    const initialFootnoteCount = getFootnoteButtons().length;

    const settingsButton = reader.getByRole('button', { name: /settings/i });
    await userEvent.click(settingsButton);
    const settings = await getReaderOverlay(root);

    await waitFor(async () => {
      await expect(await settings.findByText('Reader Settings')).toBeInTheDocument();
    });

    const increaseFontButton = settings.getByTestId('increase-font-size');
    await userEvent.click(increaseFontButton);

    await waitFor(async () => {
      const footnoteButtons = getFootnoteButtons();
      await expect(footnoteButtons.length).toBe(initialFootnoteCount);
    });

    const decreaseFontButton = settings.getByTestId('decrease-font-size');
    await userEvent.click(decreaseFontButton);
    await userEvent.click(decreaseFontButton);

    await waitFor(async () => {
      const footnoteButtons = getFootnoteButtons();
      await expect(footnoteButtons.length).toBe(initialFootnoteCount);
    });
  },
};

export const ThemeOverridesProvider: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
    background: 'light',
  },
  globals: {
    theme: 'dark',
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const readerTheme = root.querySelector('[data-yv-theme="light"]');
    await expect(readerTheme).toBeInTheDocument();

    await waitFor(
      async () => {
        const footnoteButton = root.querySelector('[data-verse-footnote] button');
        await expect(footnoteButton).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const footnoteButton = root.querySelector('[data-verse-footnote] button');
    await expect(footnoteButton?.closest('[data-yv-theme="light"]')).toBeInTheDocument();

    await userEvent.click(footnoteButton!);

    const overlays = await getReaderOverlay(root);
    await waitFor(async () => {
      const popover = overlays.queryByRole('dialog');
      await expect(popover).toBeInTheDocument();
      await expect(popover?.closest('[data-yv-theme="light"]')).toBeInTheDocument();
    });
  },
};

export const SignOutFlow: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
  },
  beforeEach: async () => {
    localStorage.clear();
    await setupAuthenticatedUser({
      avatarUrl: 'https://example.com/avatar/{width}/{height}.jpg',
    });
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const userMenuTrigger = reader.getByTestId('user-menu-trigger');
        await expect(userMenuTrigger).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const userMenuTrigger = reader.getByTestId('user-menu-trigger');

    await waitFor(async () => {
      const avatar = userMenuTrigger.querySelector('[data-slot="avatar"]');
      await expect(avatar).toBeInTheDocument();
    });

    await userEvent.click(userMenuTrigger);

    const overlays = await getReaderOverlay(root);
    await waitFor(async () => {
      const signOutButton = await overlays.findByRole('button', { name: /sign out/i });
      await expect(signOutButton).toBeInTheDocument();
    });

    const signOutButton = overlays.getByRole('button', { name: /sign out/i });
    await userEvent.click(signOutButton);

    await waitFor(async () => {
      const userMenuTriggerAfterSignOut = reader.getByTestId('user-menu-trigger');
      await expect(userMenuTriggerAfterSignOut.querySelector('img')).not.toBeInTheDocument();
    });
  },
};

export const AuthenticatedWithAvatar: Story = {
  tags: ['integration'],
  parameters: { msw: { handlers: signedInReaderHandlers } },
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
  },
  beforeEach: async () => {
    localStorage.clear();
    await setupAuthenticatedUser({
      avatarUrl: 'https://notion-avatar.app/image/avatar-1.jpg',
    });
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { reader } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const userMenuTrigger = reader.getByTestId('user-menu-trigger');
        await expect(userMenuTrigger).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const userMenuTrigger = reader.getByTestId('user-menu-trigger');

    // Radix only renders the <img> once it loads successfully.
    await waitFor(async () => {
      const avatar = userMenuTrigger.querySelector('img');
      await expect(avatar).toBeInTheDocument();
      await expect(avatar?.getAttribute('src')).toContain('notion-avatar.app/image/avatar-1.jpg');
      // Check the mock image size because a live avatar can also load successfully.
      await expect(avatar?.naturalWidth).toBe(37);
    });
  },
};

export const LoadsSavedPreferencesFromLocalStorage: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
  },
  beforeEach: () => {
    localStorage.clear();
    // Pre-populate localStorage with saved preferences. The font family is the
    // legacy Source Serif stack, so this story also covers the hydrate-time
    // migration to Untitled Serif.
    localStorage.setItem('youversion-platform:reader:font-size', '18');
    localStorage.setItem('youversion-platform:reader:font-family', SOURCE_SERIF_FONT);
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    // Verify the saved settings were applied via CSS variables
    const verseContainer = root.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]')!;
    await expect(verseContainer.style.getPropertyValue('--yv-reader-font-size')).toBe('18px');
    // The legacy Source Serif value seeded above is migrated forward on hydrate,
    // and renders with its metric-matched fallback.
    await expect(verseContainer.style.getPropertyValue('--yv-reader-font-family')).toBe(
      readerFontStack(UNTITLED_SERIF_FONT),
    );
    await expect(localStorage.getItem('youversion-platform:reader:font-family')).toBe(
      UNTITLED_SERIF_FONT,
    );

    // Open settings and verify the correct font family button is active
    const settingsButton = reader.getByRole('button', { name: /settings/i });
    await userEvent.click(settingsButton);
    const settings = await getReaderOverlay(root);

    await waitFor(async () => {
      await expect(await settings.findByText('Reader Settings')).toBeInTheDocument();
    });

    const untitledSerifButton = settings.getByRole('button', { name: /untitled/i });
    await expect(untitledSerifButton).toHaveClass('yv:bg-primary');

    const interButton = settings.getByRole('button', { name: /inter/i });
    await expect(interButton).not.toHaveClass('yv:bg-primary');
  },
};

export const AuthenticatedWithoutAvatar: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
  },
  beforeEach: async () => {
    localStorage.clear();
    await setupAuthenticatedUser();
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    await waitFor(
      async () => {
        const userMenuTrigger = reader.getByTestId('user-menu-trigger');
        await expect(userMenuTrigger).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const userMenuTrigger = reader.getByTestId('user-menu-trigger');
    // No image URL → initials fallback ("Test User" → "TU") inside the avatar circle.
    await expect(userMenuTrigger.querySelector('img')).not.toBeInTheDocument();
    await waitFor(async () => {
      const fallback = userMenuTrigger.querySelector('[data-slot="avatar-fallback"]');
      await expect(fallback).toBeInTheDocument();
      await expect(fallback).toHaveTextContent('TU');
    });

    await userEvent.click(userMenuTrigger);

    const overlays = await getReaderOverlay(root);
    await waitFor(async () => {
      const signOutButton = await overlays.findByRole('button', { name: /sign out/i });
      await expect(signOutButton).toBeInTheDocument();
    });
  },
};

/**
 * Tests that BibleReader works without auth enabled in the provider.
 * The user menu should not be visible when auth is disabled.
 */
export const WithoutAuth: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
  },
  parameters: {
    includeAuth: false,
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    // Wait for the Bible content to load
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    // Verify Bible content is displayed
    const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
    await expect(verseContainer).toBeInTheDocument();

    // User menu should not be visible when auth is disabled
    const userMenuTrigger = root.querySelector('[data-testid="user-menu-trigger"]');
    await expect(userMenuTrigger).not.toBeInTheDocument();

    // Chapter picker and version picker should still work
    const { trigger: chapterButton } = await getPickerQueries(
      canvasElement,
      /change bible book and chapter/i,
    );
    await expect(chapterButton).toBeInTheDocument();

    const { trigger: versionButton } = await getPickerQueries(canvasElement, /bible version/i);
    await expect(versionButton).toBeInTheDocument();

    // Settings should still work
    const settingsButton = reader.getByRole('button', { name: /settings/i });
    await expect(settingsButton).toBeInTheDocument();
  },
};

/**
 * A signed-out Reader inside an auth-enabled provider, as a child-directed app would embed it.
 */
export const ReaderAuthenticationDisabled: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    authenticationEnabled: false,
  },
  render: (args) => (
    <div className="yv:h-screen yv:bg-background">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    const settings = await reader.findByRole('button', { name: /settings/i });
    const controls = settings.closest<HTMLElement>('section')?.firstElementChild;
    if (!controls) throw new Error('reader toolbar controls not rendered');
    const verse = await waitFor(() => {
      const element = root.querySelector<HTMLElement>('.yv-v[v="1"]');
      if (!element) throw new Error('reader verse not rendered');
      return element;
    });
    await expect(reader.queryByTestId('user-menu-trigger')).toBeNull();

    const browser = __YV_STORYBOOK_VITEST__ ? await import('vitest/browser') : undefined;
    const page = browser?.server.provider === 'playwright' ? browser.page : undefined;
    const { innerWidth, innerHeight } = window;
    try {
      for (const width of [390, 1280]) {
        await page?.viewport(width, 800);
        // Without the account menu, the remaining controls still fill the row.
        await waitFor(async () => {
          const row = controls.getBoundingClientRect();
          const items = Array.from(controls.children, (item) => item.getBoundingClientRect());
          await expect(Math.abs(items[0]!.left - row.left)).toBeLessThan(1);
          await expect(Math.abs(items.at(-1)!.right - row.right)).toBeLessThan(1);
          await expect(row.right).toBeLessThanOrEqual(window.innerWidth);
        });
      }
    } finally {
      await page?.viewport(innerWidth, innerHeight);
    }

    await userEvent.click(verse);
    const overlay = await getReaderOverlay(root);
    const actions = within(await overlay.findByRole('dialog', { name: 'Verse actions' }));
    await expect(actions.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Copy',
      'Share',
    ]);
    await expect(overlay.queryByRole('button', { name: 'Yes Please' })).toBeNull();
  },
};

/**
 * Tests that the Bible version button in the toolbar shows a loading spinner
 * initially and then transitions to showing the version abbreviation once loaded.
 */
export const VersionButtonLoadingStates: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 111,
    book: 'JHN',
    chapter: '1',
  },
  parameters: {
    msw: {
      handlers: [
        // Delay the version endpoint so the loading state is reliably observable
        http.get('*/v1/bibles/:id', async ({ params }: { params: PathParams }) => {
          await delay(1000);
          const id = firstPathParam(params.id);
          if (!id) return new HttpResponse(null, { status: 404 });
          const bible =
            Object.entries(mockBibles.individual).find(([key]) => key === id)?.[1] ??
            mockBibles.collections.default.data.find((b) => b.id === Number(id));
          if (bible) return HttpResponse.json(bible);
          return new HttpResponse(null, { status: 404 });
        }),
      ],
    },
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    // Wait for the toolbar to mount, then capture the button in loading state
    const { trigger: versionButton } = await getPickerQueries(canvasElement, /bible version/i);

    // The delayed MSW handler guarantees the loading state is visible
    const spinner = versionButton.querySelector('[role="status"]');
    await expect(spinner).toBeInTheDocument();
    await expect(versionButton).toBeDisabled();
    await expect(versionButton).toHaveAttribute('aria-label', 'Loading Bible version');

    // After loading completes, the button should show the version abbreviation (e.g. "NIV")
    await waitFor(
      async () => {
        await expect(versionButton).not.toBeDisabled();
        // Spinner should be gone
        await expect(versionButton.querySelector('[role="status"]')).not.toBeInTheDocument();
        // aria-label should switch to "Change" once loaded
        await expect(versionButton).toHaveAttribute('aria-label', 'Change Bible version');
        // Should display the abbreviation text
        await expect(versionButton.textContent).toMatch(/[A-Z]{2,}/);
      },
      { timeout: 5000 },
    );
  },
};

/**
 * Tests that a rich intro chapter (Joshua) renders correctly with real-world content
 * including structured sections (At a Glance, Purpose, Major Themes), italic spans,
 * bold-italic spans, and special formatting classes (imt1, imt2, is, ili, ip, etc.).
 * All intro content should render correctly.
 */
export const JoshuaIntroChapter: Story = {
  tags: ['integration'],
  args: {
    defaultVersionId: 1849,
    book: 'JOS',
    chapter: 'INTRO',
  },
  render: (args) => (
    <div data-yv-sdk className="yv:h-screen">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const { root } = await getReaderStory(canvasElement);
    // Wait for the intro content to fully load (not just the renderer element)
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
        await expect(verseContainer?.textContent).toContain('Joshua');
      },
      { timeout: 5000 },
    );

    const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]')!;

    // The unavailable message should not appear
    const hasUnavailableText = verseContainer.textContent?.includes('not available');
    await expect(hasUnavailableText).not.toBeTruthy();

    // Verify key intro content rendered — title and structured sections
    await expect(verseContainer.textContent).toContain('Introduction');
    await expect(verseContainer.textContent).toContain('At a Glance');
    await expect(verseContainer.textContent).toContain('Traditionally Joshua');
    await expect(verseContainer.textContent).toContain('Purpose');
    await expect(verseContainer.textContent).toContain('Major Themes');

    // Verify structured list items rendered (ili class content)
    await expect(verseContainer.textContent).toContain('Entering the Land');
    await expect(verseContainer.textContent).toContain('Conquering the Land');
    await expect(verseContainer.textContent).toContain('Dividing the Land');

    // Verify paragraph content rendered (ip class)
    await expect(verseContainer.textContent).toContain(
      'wilderness wanderers to courageous conquerors',
    );

    // Verify special formatting rendered (bdit = bold-italic, nd = divine name)
    await expect(verseContainer.textContent).toContain('The Land of Promise');
    await expect(verseContainer.textContent).toContain('Covenant and Obedience');
    await expect(verseContainer.textContent).toContain('The Typology of Jesus');
    await expect(verseContainer.textContent).toContain('Yahweh');

    // Toolbar trigger should show "Intro" (title-case label), NOT "INTRO" (raw chapter ID)
    const { trigger: chapterButton } = await getPickerQueries(
      canvasElement,
      /change bible book and chapter/i,
    );
    await waitFor(
      async () => {
        await expect(chapterButton.textContent).toContain('Intro');
        await expect(chapterButton.textContent).not.toContain('INTRO');
      },
      { timeout: 5000 },
    );

    // Verify intro footnotes render as clickable buttons
    const footnoteButton = verseContainer.querySelector('[data-verse-footnote^="intro-"] button');
    await expect(footnoteButton).toBeInTheDocument();

    // Click the footnote and verify the popover shows note content without verse reference
    await userEvent.click(footnoteButton!);

    const overlays = await getReaderOverlay(root);
    await waitFor(async () => {
      const popover = overlays.queryByRole('dialog');
      await expect(popover).toBeInTheDocument();

      // Should show note content (e.g., "See Rashi")
      await expect(popover?.textContent).toContain('See Rashi');

      // Should NOT show a verse reference like "Joshua :intro-0"
      await expect(popover?.textContent).not.toContain('intro-0');
    });
  },
};

/**
 * Controlled mode (YPE-3705): the host supplies highlight data via the
 * `highlights` prop (core API shape, including range USFMs) and receives
 * intent events; the reader performs no highlight persistence. Tweak the
 * `highlights` arg and watch the paint follow; select verses and tap colors to
 * see `onVerseSelect` / `onHighlightApply` / `onHighlightRemove` in the
 * Actions panel. Note: taps paint nothing here — there is no host echoing the
 * intents back (see `ControlledFakeHost` for the round-trip).
 */
export const Controlled: Story = {
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    highlights: [
      { version_id: 111, passage_id: 'JHN.1.1', color: 'fffe00' },
      { version_id: 111, passage_id: 'JHN.1.3-5', color: '5dff79' },
    ],
    onVerseSelect: fn(),
    onHighlightApply: fn(),
    onHighlightRemove: fn(),
  },
  render: (args) => (
    <div className="yv:h-screen yv:bg-background">
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
};

/**
 * Splits a stored highlight into per-verse entries so it can be matched
 * against an intent's per-verse `passageIds`. API data may hold range USFMs
 * (`JHN.1.3-5`); matching those as opaque strings would silently miss, and a
 * partial removal (one verse out of a range) must split the range, not drop
 * it. Unexpandable ids pass through untouched.
 */
const toPerVerse = (h: Highlight): Highlight[] => {
  const expanded = expandPassageId(h.passage_id);
  if (!expanded) return [h];
  return expanded.verses.map((verse) => ({
    version_id: h.version_id,
    passage_id: `${expanded.book}.${expanded.chapter}.${verse}`,
    color: h.color,
  }));
};

/** True when a per-verse stored entry is covered by an intent's verses. */
const matchesIntent = (h: Highlight, intent: BibleReaderHighlightIntent) =>
  h.version_id === intent.versionId && intent.passageIds.includes(h.passage_id);

/**
 * Controlled mode with a stateful fake host that echoes `onHighlightApply` /
 * `onHighlightRemove` back into the `highlights` prop — the executable
 * reference implementation of the round-trip contract for native hosts
 * (RN Expo, YPE-3710). Selecting verses and tapping a color paints only via
 * the prop update; tapping an X circle un-paints the same way.
 */
export const ControlledFakeHost: Story = {
  name: 'Controlled (fake host)',
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    onVerseSelect: fn(),
    onHighlightApply: fn(),
    onHighlightRemove: fn(),
  },
  render: function FakeHostStory(args: BibleReaderRootProps) {
    // The host's own highlight store. A real native host owns this in its data
    // layer (with the API, cache, and optimism behind it); the reader only ever
    // sees the resulting array. Seeded with a range USFM on purpose — API data
    // can hold ranges, and intents are per-verse, so every write normalizes the
    // store through `toPerVerse` before matching.
    const [highlights, setHighlights] = useState<Highlight[]>([
      { version_id: 111, passage_id: 'JHN.1.1', color: 'fffe00' },
      { version_id: 111, passage_id: 'JHN.1.3-5', color: '5dff79' },
    ]);

    const handleApply = (intent: BibleReaderHighlightIntent) => {
      args.onHighlightApply?.(intent);
      setHighlights((prev) => [
        // Replace any existing entry for these verses (last write wins).
        ...prev.flatMap(toPerVerse).filter((h) => !matchesIntent(h, intent)),
        ...intent.passageIds.map((passage_id) => ({
          version_id: intent.versionId,
          passage_id,
          color: intent.color,
        })),
      ]);
    };

    const handleRemove = (intent: BibleReaderHighlightIntent) => {
      args.onHighlightRemove?.(intent);
      setHighlights((prev) => prev.flatMap(toPerVerse).filter((h) => !matchesIntent(h, intent)));
    };

    return (
      <div className="yv:h-screen yv:bg-background">
        <BibleReader.Root
          {...args}
          highlights={highlights}
          onHighlightApply={handleApply}
          onHighlightRemove={handleRemove}
        >
          <BibleReader.Content />
          <BibleReader.Toolbar />
        </BibleReader.Root>
      </div>
    );
  },
};

export const ChapterChangeLoadingOverlay: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-recovery', 'shadow-fresh-process'],
  decorators: [withShadowRecoveryProvider],
  parameters: {
    msw: {
      handlers: [...bibleReaderRecovery.handlers, ...globalHandlers],
    },
  },
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    verseActionItems: [{ id: 'mark', label: 'Mark verse', icon: '★', onSelect: fn() }],
  },
  render: (args) => (
    <>
      <div className="yv:h-screen yv:bg-background">
        <BibleReader.Root {...args}>
          <BibleReader.Content />
          <BibleReader.Toolbar />
        </BibleReader.Root>
      </div>
      <button type="button">After reader</button>
    </>
  ),
  play: async ({ args, canvasElement }) => {
    const { root, reader } = await getReaderStory(canvasElement);
    const [mark] = args.verseActionItems ?? [];
    if (!mark || isBuiltInVerseAction(mark)) {
      throw new Error('Custom action fixture missing');
    }
    await waitFor(
      async () => {
        const renderer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(renderer?.textContent).toContain('JHN.1');
      },
      { timeout: 5000 },
    );

    const { picker: chapterPicker } = await getPickerQueries(
      canvasElement,
      /change bible book and chapter/i,
    );
    const nextButton = chapterPicker.getByRole('button', { name: /next chapter/i });
    await waitFor(async () => {
      await expect(getComputedStyle(nextButton).pointerEvents).not.toBe('none');
    });
    const requestGate = bibleReaderRecovery.armRequestGate();

    try {
      await userEvent.click(nextButton);
      await waitFor(async () => {
        await expect(requestGate.waiting).toBe(true);
      });

      const rendererAfterClick = root.querySelector('[data-slot="yv-bible-renderer"]');
      await expect(rendererAfterClick?.textContent).toContain('JHN.1');

      await waitFor(async () => {
        const overlay = reader.getByRole('status', { name: /loading passage/i });
        const renderer = root.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]');
        const loadingRegion = root.querySelector<HTMLElement>('[aria-busy="true"]');
        if (!renderer || !loadingRegion) throw new Error('loading passage not rendered');
        await expect(overlay?.getBoundingClientRect().height ?? 0).toBeGreaterThan(0);
        await expect(Number.parseFloat(getComputedStyle(loadingRegion).opacity)).toBeLessThan(1);
        await expect(renderer?.textContent).toContain('JHN.1');
        await expect(nextButton).toBeInTheDocument();
        await expect(nextButton).toBeVisible();
      });

      const retainedVerse = root.querySelector<HTMLElement>('.yv-v[v="1"]');
      if (!retainedVerse) throw new Error('Retained verse not rendered');
      await clickStoryElement(retainedVerse);
      await expect(retainedVerse).not.toHaveClass('yv-v-selected');
      await expect(root.querySelector('[data-slot="verse-action-popover"]')).toBeNull();
      await expect(mark.onSelect).not.toHaveBeenCalled();

      const lastReaderControl = reader.getAllByRole('button').at(-1);
      if (!lastReaderControl) throw new Error('reader control not rendered');
      lastReaderControl.focus();
      await expect(root.activeElement).toBe(lastReaderControl);
      const afterReader = within(canvasElement).getByRole('button', { name: 'After reader' });
      await verifyNativeBrowserKey('{Tab}', async () => {
        await expect(document.activeElement).toBe(afterReader);
      });
    } finally {
      requestGate.release();
    }

    await waitFor(
      async () => {
        const renderer = root.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]');
        if (!renderer) throw new Error('passage renderer not rendered');
        await expect(renderer?.textContent).toContain('JHN.2');
        await expect(reader.queryByRole('status', { name: /loading passage/i })).toBeNull();
        await expect(root.querySelector('[aria-busy="true"]')).toBeNull();
      },
      { timeout: 5000 },
    );

    const scroller = root.querySelector('main');
    await expect(scroller?.scrollTop).toBe(0);
    const nextVerse = root.querySelector<HTMLElement>('.yv-v[v="1"]');
    if (!nextVerse) throw new Error('Destination verse not rendered');
    await expect(nextVerse).not.toHaveClass('yv-v-selected');
    await expect(root.querySelector('[data-slot="verse-action-popover"]')).toBeNull();
    await userEvent.click(nextVerse);
    const overlay = await getReaderOverlay(root);
    await userEvent.click(await overlay.findByRole('button', { name: 'Mark verse' }));
    await expect(mark.onSelect).toHaveBeenCalledTimes(1);
    await expect(mark.onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        versionId: 111,
        passageIds: ['JHN.2.1'],
        shareData: expect.objectContaining({ verseText: 'Passage text for JHN.2.' }),
      }),
    );
  },
};

export const ClipboardFailureAfterScrolling: Story = {
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-fresh-process'],
  args: {
    defaultVersionId: 111,
    defaultBook: 'JHN',
    defaultChapter: '1',
    getVerseIndicator: ({ passageId }) =>
      passageId === 'JHN.1.3' ? { label: 'Open marker for John 1:3' } : undefined,
    onVerseIndicatorPress: fn(),
  },
  render: (args) => (
    <div style={{ blockSize: 520, inlineSize: 320 }}>
      <BibleReader.Root {...args}>
        <BibleReader.Content />
        <BibleReader.Toolbar />
      </BibleReader.Root>
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const shareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share');
    const writes: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string): Promise<void> => {
          writes.push(text);
          return Promise.reject(new DOMException('Clipboard permission denied', 'NotAllowedError'));
        },
      },
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: () => Promise.reject(new DOMException('Share not permitted', 'NotAllowedError')),
    });
    try {
      const { root, reader } = await getReaderStory(canvasElement);
      const { scroller, verse } = await waitFor(() => {
        const scroller = root.querySelector<HTMLElement>('main');
        const verse = root.querySelector<HTMLElement>('.yv-v[v="40"]');
        if (!scroller || !verse) throw new Error('long chapter not rendered');
        return { scroller, verse };
      });
      await reader.findByRole('heading', { name: /John/i });
      const status = reader.getByRole('status', { name: '' });
      verse.scrollIntoView({ block: 'center' });
      await userEvent.click(verse);
      for (const action of ['Copy', 'Share']) {
        verse.scrollIntoView({ block: 'center' });
        await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(scroller.clientHeight));
        const overlay = await getReaderOverlay(root);
        await userEvent.click(await overlay.findByRole('button', { name: action }));
        await waitFor(() => expect(status).not.toBeEmptyDOMElement());
        await expect(status).toHaveAttribute('aria-live', 'polite');
        await expect(verse).toHaveClass('yv-v-selected');
        await waitFor(() => expect(overlay.getByRole('button', { name: 'Copy' })).toBeVisible());

        const expectWarningInView = () => {
          const warningBounds = status.getBoundingClientRect();
          const readerBounds = scroller.getBoundingClientRect();
          void expect(warningBounds.height).toBeGreaterThan(0);
          void expect(warningBounds.top).toBeGreaterThanOrEqual(Math.max(readerBounds.top, 0));
          void expect(warningBounds.bottom).toBeLessThanOrEqual(
            Math.min(readerBounds.bottom, window.innerHeight),
          );
        };
        await waitFor(expectWarningInView);
        scroller.scrollTop += 80;
        await waitFor(expectWarningInView);
      }
      await expect(writes).toHaveLength(2);
      await userEvent.keyboard('{Escape}');
      await expect(verse).not.toHaveClass('yv-v-selected');

      const indicator = reader.getByRole('button', { name: 'Open marker for John 1:3' });
      const mark = indicator.parentElement?.querySelector('[data-slot="verse-indicator-mark"]');
      if (!mark) throw new Error('Verse number marker not rendered');
      const warning = status.getBoundingClientRect();
      const marker = mark.getBoundingClientRect();
      scroller.scrollTop += marker.top + marker.height / 2 - (warning.top + warning.height / 2);

      const bounds = status.getBoundingClientRect();
      const overlap = mark.getBoundingClientRect();
      const x = overlap.left + overlap.width / 2;
      const y = overlap.top + overlap.height / 2;
      await expect(x).toBeGreaterThan(bounds.left);
      await expect(x).toBeLessThan(bounds.right);
      await expect(y).toBeGreaterThan(bounds.top);
      await expect(y).toBeLessThan(bounds.bottom);
      await expect(root.elementFromPoint(x, y)).toBe(status);

      if (__YV_STORYBOOK_VITEST__) {
        const { server, userEvent: browserUserEvent } = await import('vitest/browser');
        if (server.provider === 'playwright') {
          await browserUserEvent.click(status, {
            position: { x: x - bounds.left, y: y - bounds.top },
          });
          await expect(args.onVerseIndicatorPress).not.toHaveBeenCalled();
        }
      }
    } finally {
      if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
      else Reflect.deleteProperty(navigator, 'clipboard');
      if (shareDescriptor) Object.defineProperty(navigator, 'share', shareDescriptor);
      else Reflect.deleteProperty(navigator, 'share');
    }
  },
};
