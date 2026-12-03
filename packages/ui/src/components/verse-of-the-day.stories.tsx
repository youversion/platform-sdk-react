import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within, userEvent, spyOn } from 'storybook/test';
import { http, HttpResponse } from 'msw';

import { VerseOfTheDay } from './verse-of-the-day';
import {
  verifyNativeBrowserKey,
  waitFor,
  waitForElement,
  waitForShadowContent,
  waitForShadowRoot,
} from '@/test/storybook-dom';
import { ScriptureStoryDataProvider } from '@/test/scripture-story-data';
import { createVotdRecovery } from '@/test/shadow-recovery-mocks';
import { ShadowRecoveryStoryProvider } from '@/test/shadow-recovery-provider';
import { globalHandlers } from '@/test/mocks/handlers';
import mockBibles from '@/test/mock-data/bibles.json';

const votdRecovery = createVotdRecovery();

const withShadowRecoveryProvider = (Story: React.ComponentType) => (
  <ShadowRecoveryStoryProvider apiHost={votdRecovery.apiHost}>
    <Story />
  </ShadowRecoveryStoryProvider>
);

const withScriptureStoryData = (Story: React.ComponentType) => (
  <ScriptureStoryDataProvider>
    <Story />
  </ScriptureStoryDataProvider>
);

const meta = {
  title: 'Components/VerseOfTheDay',
  component: VerseOfTheDay,
  parameters: {
    layout: 'fullscreen',
  },
  render: (args) => (
    <div className="yv:w-full">
      <VerseOfTheDay {...args} />
    </div>
  ),
  tags: ['autodocs'],
  argTypes: {
    background: {
      table: { disable: true },
    },
    // We are intentionally not allowing controls
    // for dayOfYear and versionId, since they are
    // mocked, essentially hard-coded, above.
    versionId: {
      table: {
        disable: true,
      },
    },
    dayOfYear: {
      table: {
        disable: true,
      },
    },
    showSunIcon: {
      control: 'boolean',
    },
    showBibleAppAttribution: {
      control: 'boolean',
    },
    showShareButton: {
      control: 'boolean',
    },
    size: {
      control: { type: 'select' },
      options: ['default', 'lg'],
    },
  },
} satisfies Meta<typeof VerseOfTheDay>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    versionId: 111, // This is intentionally set to NIV due to mock data
    showSunIcon: true,
    showBibleAppAttribution: true,
    showShareButton: true,
    size: 'default',
    highlights: [],
  },
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  decorators: [withScriptureStoryData],
  play: async ({ canvasElement }) => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async () => Promise.resolve(),
    });
    const mockSpy = spyOn(navigator, 'share');
    const canvas = within(await waitForShadowContent(await waitForShadowRoot(canvasElement)));

    // Wait for component to load, then check that the verse appears.
    await waitFor(() =>
      expect(canvas.getByText(/for I am about to do something new/i)).toBeInTheDocument(),
    );
    await expect(await canvas.findByText(/isaiah 43:19/i)).toBeInTheDocument();
    await expect(await canvas.findByTitle(/Sun/i)).toBeInTheDocument();
    await expect(await canvas.findByTitle(/Bible App/i)).toBeInTheDocument();

    await userEvent.click(await canvas.findByRole('button', { name: /share/i }));
    await expect(mockSpy).toHaveBeenCalledTimes(1);
    const callArgs = mockSpy.mock.calls[0]?.[0];
    await expect(callArgs).toHaveProperty('text');
    await expect(callArgs?.text).toContain('For I am about to do something new');
    await expect(callArgs?.text).toContain('Isaiah 43:19 NIV');
  },
};

export const OfflineRecovery: Story = {
  args: {
    versionId: 111,
    showSunIcon: true,
    showBibleAppAttribution: true,
    showShareButton: true,
    size: 'default',
    highlights: [],
  },
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-recovery'],
  parameters: {
    msw: {
      handlers: [...votdRecovery.handlers, ...globalHandlers],
    },
  },
  decorators: [withShadowRecoveryProvider],
  loaders: [
    ({ abortSignal }) => {
      votdRecovery.resetRequestGate(abortSignal);
      return {};
    },
  ],
  render: (args) => (
    <>
      <button type="button">Before Verse of the Day</button>
      <div className="yv:w-full">
        <VerseOfTheDay {...args} />
      </div>
      <button type="button">After Verse of the Day</button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const requestGate = votdRecovery.getRequestGate();
    const root = await waitForShadowRoot(canvasElement);
    const canvas = within(await waitForShadowContent(root));
    const alert = await canvas.findByRole('alert');
    const shareButton = canvas.getByRole('button', { name: /share/i });
    const attribution = canvas.getByTitle(/Bible App/i);
    const attributionLogo = attribution.closest('svg');
    if (!attributionLogo) throw new Error('Bible App attribution not rendered');

    await expect(alert.getBoundingClientRect().height).toBeGreaterThan(0);
    await expect(alert).not.toBeEmptyDOMElement();
    await expect(alert.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    await expect(shareButton).toBeDisabled();
    await expect(attribution).toBeInTheDocument();
    const alertRect = alert.getBoundingClientRect();
    await expect(alertRect.top).toBeGreaterThanOrEqual(
      shareButton.getBoundingClientRect().bottom - 1,
    );
    await expect(alertRect.bottom).toBeLessThanOrEqual(
      attributionLogo.getBoundingClientRect().top + 1,
    );

    const afterVerseOfTheDay = within(canvasElement).getByRole('button', {
      name: 'After Verse of the Day',
    });
    const beforeVerseOfTheDay = within(canvasElement).getByRole('button', {
      name: 'Before Verse of the Day',
    });
    beforeVerseOfTheDay.focus();
    await verifyNativeBrowserKey('{Tab}', async () => {
      await expect(document.activeElement).toBe(afterVerseOfTheDay);
    });

    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));

    try {
      await waitFor(async () => {
        await expect(requestGate.waiting).toBe(true);
      });
      await waitFor(async () => {
        const loading = canvas.getByRole('status', { name: /loading verse/i });
        await expect(loading.getBoundingClientRect().height).toBeGreaterThan(0);
        await expect(canvas.queryByRole('alert')).not.toBeInTheDocument();
      });
    } finally {
      requestGate.release();
    }

    await waitFor(async () => {
      await expect(canvas.getByText(/for I am about to do something new/i)).toBeInTheDocument();
      await expect(canvas.getByText(/isaiah 43:19/i)).toBeInTheDocument();
      await expect(canvas.queryByRole('alert')).not.toBeInTheDocument();
      await expect(canvas.queryByRole('status')).not.toBeInTheDocument();
      await expect(shareButton).toBeEnabled();
    });
  },
};

export const WideContainer: Story = {
  args: {
    versionId: 111,
    showSunIcon: true,
    showBibleAppAttribution: true,
    showShareButton: true,
    size: 'default',
  },
  tags: ['integration'],
  parameters: {
    layout: 'fullscreen',
  },
  render: (args) => (
    <div className="yv:p-8" style={{ width: 900 }}>
      <VerseOfTheDay {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const canvas = within(await waitForShadowContent(root));

    await waitFor(() =>
      expect(canvas.getByText(/for I am about to do something new/i)).toBeInTheDocument(),
    );

    const card = root.querySelector('section[data-yv-sdk][data-yv-theme]');
    const contentGroup = root.querySelector('section[data-yv-sdk][data-yv-theme] > div');
    const bibleText = root.querySelector('[data-slot="yv-bible-renderer"]');

    await expect(card).not.toBeNull();
    await expect(contentGroup).not.toBeNull();
    await expect(bibleText).not.toBeNull();

    const cardRect = card?.getBoundingClientRect();
    const contentGroupRect = contentGroup?.getBoundingClientRect();
    const leftWhitespace = (contentGroupRect?.left ?? 0) - (cardRect?.left ?? 0);
    const rightWhitespace = (cardRect?.right ?? 0) - (contentGroupRect?.right ?? 0);

    await expect(cardRect?.width ?? 0).toBeGreaterThan(800);
    await expect(contentGroupRect?.width ?? 0).toBeLessThanOrEqual(600);
    await expect(bibleText?.getBoundingClientRect().width ?? 0).toBeLessThanOrEqual(600);
    await expect(Math.abs(leftWhitespace - rightWhitespace)).toBeLessThanOrEqual(1);
  },
};

export const Large: Story = {
  args: {
    versionId: 111,
    size: 'lg',
  },
  tags: ['integration'],
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const canvas = within(await waitForShadowContent(root));
    await waitFor(() =>
      expect(canvas.getByText(/for I am about to do something new/i)).toBeInTheDocument(),
    );
    await expect(root.querySelector('section[data-size="lg"]')).toBeInTheDocument();
    await expect(root.querySelector('[data-slot="yv-bible-renderer"]')).toHaveStyle({
      '--yv-reader-font-size': '20px',
    });
  },
};

export const Minimal: Story = {
  args: {
    versionId: 111,
    showSunIcon: false,
    showShareButton: false,
    showBibleAppAttribution: false,
  },
};

export const WithHighlights: Story = {
  args: {
    versionId: 111,
    showSunIcon: true,
    showBibleAppAttribution: true,
    showShareButton: false,
    highlights: [{ version_id: 111, passage_id: 'ISA.43.19', color: 'fffe00' }],
  },
};

/** The box around an element's rendered text, not its full-width block. */
function textBox(element: Element | null): DOMRect | undefined {
  if (!element) return undefined;
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
}

/**
 * The sun, eyebrow, and reference form one lockup in the interface's
 * direction, whatever direction the Scripture runs: both lines of text start
 * at the same edge, with the sun just before them.
 */
async function expectHeaderLockup(root: ShadowRoot, interfaceDirection: 'ltr' | 'rtl') {
  const icon = root.querySelector('[data-slot="card-icon"]')?.getBoundingClientRect();
  const eyebrow = textBox(root.querySelector('[data-slot="eyebrow"]'));
  const reference = textBox(root.querySelector('[data-slot="reference"]'));
  if (!icon || !eyebrow || !reference) throw new Error('header lockup not rendered');

  const start = interfaceDirection === 'ltr' ? 'left' : 'right';
  await expect(Math.abs(reference[start] - eyebrow[start])).toBeLessThan(2);

  const iconGap =
    interfaceDirection === 'ltr' ? eyebrow.left - icon.right : icon.left - eyebrow.right;
  await expect(iconGap).toBeGreaterThanOrEqual(0);
  await expect(iconGap).toBeLessThan(16);
}

export const RtlInterfaceWithLtrScripture: Story = {
  args: {
    versionId: 111,
    showSunIcon: true,
    showBibleAppAttribution: true,
    showShareButton: true,
    scriptureDirection: 'ltr',
  },
  globals: {
    interfaceDirection: 'rtl',
    locale: 'ar',
  },
  tags: ['integration'],
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const canvas = within(await waitForShadowContent(root));
    await canvas.findByText(/for I am about to do something new/i);
    const card = root.querySelector('section[data-yv-sdk]');
    const icon = root.querySelector('[data-slot="card-icon"]');
    const action = root.querySelector('[data-slot="card-action"]');
    const renderer = root.querySelector('[data-slot="yv-bible-renderer"]');

    await expect(card).toHaveAttribute('dir', 'rtl');
    await expect(renderer).toHaveAttribute('dir', 'ltr');
    await expect(root.querySelector('[data-slot="copyright"]')).toHaveAttribute('dir', 'ltr');
    await expectHeaderLockup(root, 'rtl');
    await expect(icon?.getBoundingClientRect().left ?? 0).toBeGreaterThan(
      action?.getBoundingClientRect().left ?? 0,
    );
  },
};

const arabicVersion = {
  ...mockBibles.individual['111'],
  localized_abbreviation: 'SVD',
  language_tag: 'ar',
  copyright: 'الكتاب المقدس، ترجمة فان دايك\nجميع الحقوق محفوظة لجمعية الكتاب المقدس',
};

const arabicPassage = {
  id: 'ISA.43.19',
  content:
    '<div dir="rtl"><div class="p"><span class="v" v="19">19</span>هأَنَذَا صَانِعٌ أَمْرًا جَدِيدًا. الآنَ يَنْبُتُ. أَلاَ تَعْرِفُونَهُ؟ أَجْعَلُ فِي الْبَرِّيَّةِ طَرِيقًا، فِي الْقَفْرِ أَنْهَارًا.</div></div>',
  reference: 'إشعياء 43:19',
};

const arabicScriptureHandlers = [
  http.get('*/v1/bibles/111/passages/ISA.43.19', () => HttpResponse.json(arabicPassage)),
  http.get('*/v1/bibles/111', () => HttpResponse.json(arabicVersion)),
  ...globalHandlers,
];

/** An Arabic app showing Arabic Scripture: the whole card runs right to left. */
export const RtlInterfaceAndScripture: Story = {
  args: {
    versionId: 111,
  },
  globals: {
    interfaceDirection: 'rtl',
    locale: 'ar',
  },
  tags: ['integration'],
  parameters: {
    msw: { handlers: arabicScriptureHandlers },
  },
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await waitForShadowContent(root);
    await waitForElement(root, '[data-slot="copyright"]', 'copyright not rendered');

    await expect(root.querySelector('section[data-yv-sdk]')).toHaveAttribute('dir', 'rtl');
    await expect(root.querySelector('[data-slot="copyright"]')).toHaveAttribute('dir', 'rtl');
    await expectHeaderLockup(root, 'rtl');
  },
};

/**
 * RTL Scripture inside an LTR interface. The copyright follows the
 * Scripture's direction so it lines up with the verse it attributes.
 */
export const RtlScriptureWithLtrInterface: Story = {
  args: {
    versionId: 111,
    size: 'lg',
  },
  globals: {
    interfaceDirection: 'ltr',
    locale: 'en',
  },
  tags: ['integration'],
  parameters: {
    msw: { handlers: arabicScriptureHandlers },
  },
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await waitForShadowContent(root);
    await waitForElement(root, '[data-slot="copyright"]', 'copyright not rendered');

    await expect(root.querySelector('section[data-yv-sdk]')).toHaveAttribute('dir', 'ltr');
    await expect(root.querySelector('[data-slot="copyright"]')).toHaveAttribute('dir', 'rtl');
    await expectHeaderLockup(root, 'ltr');
  },
};

export const RealAPI: Story = {
  args: {
    showSunIcon: true,
    showBibleAppAttribution: true,
    showShareButton: true,
    size: 'default',
  },
  parameters: {
    msw: {
      handlers: null,
    },
  },
};
