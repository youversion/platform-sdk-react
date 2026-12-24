import { checkMotionPreferences } from '../test/storybook-motion';
import i18n from '@/i18n';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { within, expect, fn, userEvent, waitFor } from 'storybook/test';
import { useState } from 'react';
import { http, HttpResponse } from 'msw';
import { BibleCard, type BibleCardProps } from './bible-card';
import {
  requireShadowContent,
  verifyNativeBrowserKey,
  waitForShadowContent,
  waitForShadowRoot,
} from '../test/storybook-dom';
import { ScriptureStoryDataProvider } from '../test/scripture-story-data';
import { createBibleCardRecovery } from '../test/shadow-recovery-mocks';
import { ShadowRecoveryStoryProvider } from '../test/shadow-recovery-provider';
import { globalHandlers } from '../test/mocks/handlers';

const bibleCardRecovery = createBibleCardRecovery();

const withScriptureStoryData = (Story: React.ComponentType) => (
  <ScriptureStoryDataProvider>
    <Story />
  </ScriptureStoryDataProvider>
);

async function getVersionPickerQueries(container: ParentNode, triggerName: RegExp) {
  const root = await waitForShadowRoot(container);
  const content = await waitForShadowContent(root);
  return waitFor(() => {
    const picker = within(content);
    const trigger = picker.queryByRole('button', { name: triggerName });
    if (!trigger) throw new globalThis.Error('version picker trigger not rendered');
    return { root, picker, trigger };
  });
}

async function getVersionPickerOverlay(root: ShadowRoot) {
  return waitFor(() => {
    const overlay = root.querySelector<HTMLElement>('[data-yv-shadow-local-overlay]');
    if (!overlay) throw new globalThis.Error('version picker overlay not rendered');
    return within(overlay);
  });
}

function ControlledBibleCard(props: BibleCardProps): React.ReactNode {
  const [versionId, setVersionId] = useState(props.versionId ?? props.defaultVersionId ?? 111);
  return (
    <BibleCard
      {...props}
      versionId={versionId}
      onVersionChange={(nextVersionId) => {
        props.onVersionChange?.(nextVersionId);
        setVersionId(nextVersionId);
      }}
    />
  );
}

const meta = {
  title: 'Components/BibleCard',
  component: BibleCard,
  parameters: {
    layout: 'fullscreen',
  },
  render: (args) => (
    <div className="yv:w-full">
      <BibleCard {...args} />
    </div>
  ),
  tags: ['autodocs'],
  argTypes: {
    background: {
      table: { disable: true },
    },
    reference: {
      control: 'text',
      description: 'USFM reference (e.g., "JHN.3.16", "JHN.3.16-17", "JHN.3")',
    },
    versionId: {
      control: 'number',
      description: 'Bible version ID (e.g., 206 for NLT)',
    },
    showVersionPicker: {
      control: 'boolean',
      description: 'toggle version picker',
    },
    maxWidth: {
      description:
        'Painted section max-width. A number is CSS px (default 700). Pass "100%" for full-bleed; that path keeps the 600px inner column. Scripture fills the inner column (the card lifts the 65ch renderer measure).',
    },
  },
} satisfies Meta<typeof BibleCard>;

export default meta;

type Story = StoryObj<typeof meta>;

const withShadowRecoveryProvider = (Story: React.ComponentType) => (
  <ShadowRecoveryStoryProvider apiHost={bibleCardRecovery.apiHost}>
    <Story />
  </ShadowRecoveryStoryProvider>
);

export const Default: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
  },
};

export const WithAudio: Story = {
  args: { reference: 'JHN.1.1', versionId: 111, showVersionPicker: true, audio: true },
  parameters: {
    docs: {
      description: {
        story:
          'Play appears when the app key has access to a recording that covers the entire passage.',
      },
    },
  },
};

export const WithHighlights: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    highlights: [
      { version_id: 111, passage_id: 'LUK.1.39', color: 'fffe00' },
      { version_id: 111, passage_id: 'LUK.1.41-42', color: '5dff79' },
    ],
  },
};

export const RtlInterfaceWithLtrScripture: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    showVersionPicker: true,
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
    const { trigger: versionPicker } = await getVersionPickerQueries(
      canvasElement,
      /تغيير إصدار الكتاب المقدس/i,
    );
    await canvas.findByText(/at that time mary got ready/i);
    const card = root.querySelector('section[data-yv-sdk]');
    const reference = root.querySelector('h2');
    const renderer = root.querySelector('[data-slot="yv-bible-renderer"]');

    await expect(card).toHaveAttribute('dir', 'rtl');
    await expect(renderer).toHaveAttribute('dir', 'ltr');
    await expect(reference?.querySelector('bdi')).toHaveAttribute('dir', 'auto');
    await expect(reference?.getBoundingClientRect().left ?? 0).toBeGreaterThan(
      versionPicker.getBoundingClientRect().left,
    );
  },
};

export const WideContainer: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    maxWidth: '100%',
  },
  tags: ['integration'],
  parameters: {
    layout: 'fullscreen',
  },
  render: (args) => (
    <div className="yv:p-8" style={{ width: 900 }}>
      <BibleCard {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const canvas = within(await waitForShadowContent(root));

    await waitFor(async () => {
      await expect(canvas.getByText(/at that time mary got ready/i)).toBeInTheDocument();
    });

    const card = root.querySelector('section[data-yv-sdk][data-yv-theme]');
    const contentGroup = root.querySelector('section[data-yv-sdk][data-yv-theme] > div');
    const bibleText = root.querySelector('[data-slot="yv-bible-renderer"]');

    await expect(card).not.toBeNull();
    await expect(contentGroup).not.toBeNull();
    await expect(bibleText).not.toBeNull();

    const cardWidth = card?.getBoundingClientRect().width ?? 0;
    const contentGroupRect = contentGroup?.getBoundingClientRect();
    const cardRect = card?.getBoundingClientRect();
    const leftWhitespace = (contentGroupRect?.left ?? 0) - (cardRect?.left ?? 0);
    const rightWhitespace = (cardRect?.right ?? 0) - (contentGroupRect?.right ?? 0);
    const bibleTextWidth = bibleText?.getBoundingClientRect().width ?? 0;

    await expect(cardWidth).toBeGreaterThan(800);
    await expect(contentGroupRect?.width ?? 0).toBeLessThanOrEqual(600);
    await expect(bibleTextWidth).toBeLessThanOrEqual(600);
    await expect(Math.abs(leftWhitespace - rightWhitespace)).toBeLessThanOrEqual(1);
  },
};

export const DarkMode: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
  },
  globals: {
    theme: 'dark',
  },
};

export const WithVersionPicker: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    showVersionPicker: true,
    highlights: [],
  },
  globals: {
    theme: 'dark',
  },
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  decorators: [withScriptureStoryData],
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const canvas = within(await waitForShadowContent(root));

    // Wait for initial content to load
    const {
      root: pickerRoot,
      picker,
      trigger: versionPickerButton,
    } = await getVersionPickerQueries(canvasElement, /change bible version/i);

    await waitFor(async () => {
      await expect(versionPickerButton).toHaveTextContent(/NIV/i);
      await expect(canvas.getByText(/at that time mary got ready/i)).toBeInTheDocument();
    });

    // Open version picker dialog
    await userEvent.click(versionPickerButton);
    const overlay = await getVersionPickerOverlay(pickerRoot);

    const dialog = await overlay.findByRole('dialog');
    await expect(dialog).toBeInTheDocument();
    await waitFor(async () => {
      await expect(pickerRoot.activeElement).toBe(dialog);
    });

    // Wait for versions to actually load (not just the container)
    await waitFor(async () => {
      const versionList = overlay.getByTestId('version-list');
      // Search for New International Version to exist to show data came back from API
      await within(versionList).findByText(/new international version 2011/i);
      const items = await within(versionList).findAllByRole('listitem');
      await expect(items.length).toBeGreaterThan(0);
    });

    // Search for Amplified Bible
    const searchInput = overlay.getByRole('textbox', {
      name: i18n.t('searchVersions'),
    });
    await userEvent.type(searchInput, 'amplified bible');

    await waitFor(async () => {
      const versionList = overlay.getByTestId('version-list');
      const versionItems = within(versionList).getAllByRole('listitem');
      await expect(versionItems).toHaveLength(1);
      await expect(versionItems[0]).toHaveTextContent(/amplified bible/i);
    });

    // Select Amplified Bible version
    const versionListItem = overlay.getByRole('listitem', {
      name: /amplified bible/i,
    });
    await userEvent.click(versionListItem);

    // Verify version changed to AMP
    await waitFor(async () => {
      await expect(picker.getByRole('button', { name: /change bible version/i })).toHaveTextContent(
        'AMP',
      );
    });

    await waitFor(async () => {
      const heading = canvas.getByRole('heading', { level: 2, name: /luke 1:39-45/i });
      await expect(heading).toHaveTextContent(/amp/i);
    });
  },
};

export const WithControlledVersionPicker: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    showVersionPicker: true,
    onVersionChange: fn(),
  },
  tags: ['integration'],
  render: (args) => <ControlledBibleCard {...args} />,
  play: async ({ args, canvasElement }) => {
    const { root, trigger } = await getVersionPickerQueries(canvasElement, /change bible version/i);
    await waitFor(async () => {
      await expect(trigger).toBeEnabled();
      await expect(trigger).toHaveTextContent(/NIV/i);
    });
    await userEvent.click(trigger);
    const overlay = await getVersionPickerOverlay(root);
    const searchInput = overlay.getByRole('textbox', { name: i18n.t('searchVersions') });
    await userEvent.type(searchInput, 'amplified bible');
    const amplified = await overlay.findByRole('listitem', { name: /amplified bible/i });

    await userEvent.click(amplified);

    await expect(args.onVersionChange).toHaveBeenCalledWith(1588);
    await waitFor(async () => {
      await expect(
        within(requireShadowContent(root)).getByRole('heading', {
          level: 2,
          name: /luke 1:39-45/i,
        }),
      ).toHaveTextContent(/amp/i);
    });
  },
};

export const WithNativeVersionPickerCallback: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    showVersionPicker: true,
    onVersionPickerPress: fn(),
  },
  tags: ['integration'],
  play: async ({ args, canvasElement }) => {
    const { root, trigger } = await getVersionPickerQueries(canvasElement, /change bible version/i);
    await waitFor(async () => {
      await expect(trigger).toBeEnabled();
      await expect(trigger).toHaveTextContent(/NIV/i);
    });

    await userEvent.click(trigger);

    await expect(args.onVersionPickerPress).toHaveBeenCalledWith({
      languageId: 'en',
      versionId: 111,
    });
    await expect(root.querySelector('[data-yv-shadow-local-overlay]')).toBeNull();
  },
};

export const RealAPI: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    showVersionPicker: true,
  },
  parameters: {
    msw: {
      handlers: null,
    },
  },
};

export const Error: Story = {
  args: {
    reference: 'LUK.1.39-45',
    versionId: 111,
    showVersionPicker: true,
  },
  tags: ['integration', 'shadow-dom', 'cross-browser', 'shadow-recovery'],
  parameters: {
    msw: {
      // Story handlers replace preview handlers, so restore the global set.
      // MSW uses the first match; keep the recovery 500 override first.
      handlers: [...bibleCardRecovery.handlers, ...globalHandlers],
    },
  },
  decorators: [withShadowRecoveryProvider],
  render: (args) => (
    <>
      <div className="yv:w-full">
        <BibleCard {...args} />
      </div>
      <button type="button">After card</button>
    </>
  ),
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const canvas = within(await waitForShadowContent(root));

    // The header slot carries the "Error" label; the body block is the one alert.
    await waitFor(async () => {
      await expect(canvas.getByRole('heading', { level: 2, name: /error/i })).toBeInTheDocument();
    });

    const alerts = canvas.getAllByRole('alert');
    const alert = alerts[0];
    if (!alert) throw new globalThis.Error('error alert not rendered');
    await expect(alerts).toHaveLength(1);
    await expect(alert.getBoundingClientRect().height).toBeGreaterThan(0);
    await expect(alert).toHaveTextContent(
      'The Bible service is having trouble right now. Please try again in a moment.',
    );
    // role="alert" implies assertive. The explicit polite value holds the
    // announcement down, so a failed load does not interrupt the reader.
    await expect(alert).toHaveAttribute('aria-live', 'polite');

    // The picker is the in-card recovery path: a 404 is fixed by switching versions.
    const { root: pickerRoot, trigger: versionPickerButton } = await getVersionPickerQueries(
      canvasElement,
      /change bible version/i,
    );

    await waitFor(async () => {
      await expect(versionPickerButton).toBeEnabled();
      await expect(versionPickerButton).toHaveTextContent(/NIV/i);
    });
    const alertRect = alert.getBoundingClientRect();
    const pickerRect = versionPickerButton.getBoundingClientRect();
    await expect(alertRect.top).toBeGreaterThanOrEqual(pickerRect.bottom - 1);

    const afterCard = within(canvasElement).getByRole('button', { name: 'After card' });
    versionPickerButton.focus();
    await expect(root.activeElement).toBe(versionPickerButton);
    await verifyNativeBrowserKey('{Tab}', async () => {
      await expect(document.activeElement).toBe(afterCard);
    });

    // Walk the recovery path: switch to a version whose passage resolves.
    await userEvent.click(versionPickerButton);

    const overlay = await getVersionPickerOverlay(pickerRoot);
    const searchInput = overlay.getByRole('textbox', { name: i18n.t('searchVersions') });

    await userEvent.type(searchInput, 'amplified bible');

    await waitFor(async () => {
      const versionList = overlay.getByTestId('version-list');
      const versionItems = within(versionList).getAllByRole('listitem');
      await expect(versionItems).toHaveLength(1);
      await expect(versionItems[0]).toHaveTextContent(/amplified bible/i);
    });

    await userEvent.click(overlay.getByRole('listitem', { name: /amplified bible/i }));

    // The error clears: no alert, and the passage replaces the "Error" heading.
    await waitFor(async () => {
      await expect(canvas.queryByRole('alert')).toBeNull();
      await expect(canvas.getByText(/at that time mary got ready/i)).toBeInTheDocument();
    });

    await expect(
      canvas.getByRole('heading', { level: 2, name: /luke 1:39-45/i }),
    ).toHaveTextContent(/amp/i);
  },
};

// A typical-length verse (about 100 characters, the median Verse of the Day),
// held until the play function has measured the loading state.
let releaseTypicalPassage: () => void = () => undefined;
let typicalPassageReleased = Promise.resolve();
const typicalPassageHandler = http.get('*/v1/bibles/111/passages/ISA.40.31', async () => {
  await typicalPassageReleased;
  return HttpResponse.json({
    id: 'ISA.40.31',
    reference: 'Isaiah 40:31',
    version_id: 111,
    content:
      '<div><div class="p"><span class="yv-v" v="31"></span><span class="yv-vlbl">31</span>But those who hope in the LORD will renew their strength. They will soar on wings like eagles;</div></div>',
  });
});

const loadingReservationWidths = [
  { name: 'phone', width: 358 },
  { name: 'desktop', width: 700 },
] as const;

export const LoadingReservesTypicalHeight: Story = {
  args: {
    reference: 'ISA.40.31',
    versionId: 111,
    showVersionPicker: true,
  },
  tags: ['integration'],
  parameters: {
    msw: { handlers: [typicalPassageHandler, ...globalHandlers] },
  },
  loaders: [
    () => {
      typicalPassageReleased = new Promise((resolve) => {
        releaseTypicalPassage = resolve;
      });
      return {};
    },
  ],
  render: (args) => (
    <>
      {loadingReservationWidths.map(({ name, width }) => (
        <div key={name} data-testid={`card-${name}`} style={{ width }}>
          <BibleCard {...args} />
          <div data-testid={`below-${name}`} />
        </div>
      ))}
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cards = await Promise.all(
      loadingReservationWidths.map(async ({ name }) => {
        const wrapper = await canvas.findByTestId(`card-${name}`);
        const content = await waitForShadowContent(await waitForShadowRoot(wrapper));
        await within(content).findAllByRole('status');
        const below = canvas.getByTestId(`below-${name}`);
        const height = () =>
          below.getBoundingClientRect().top - wrapper.getBoundingClientRect().top;
        return { name, content, height, loadingHeight: height() };
      }),
    );

    const loader = cards[0]!.content.querySelector('div[role="status"] svg');
    if (!loader) throw new globalThis.Error('Missing passage loader');
    try {
      await checkMotionPreferences(async (reduced) => {
        await expect(loader).toBeVisible();
        const animations = loader.getAnimations();
        if (reduced) {
          await expect(animations).toHaveLength(0);
        } else {
          const [spin] = animations;
          await expect(spin?.playState).toBe('running');
          await expect(spin?.effect?.getTiming().iterations).toBe(Infinity);
          const initial = getComputedStyle(loader).transform;
          await waitFor(() => expect(getComputedStyle(loader).transform).not.toBe(initial));
        }
      });
    } finally {
      releaseTypicalPassage();
    }
    await waitFor(() => expect(loader).not.toBeInTheDocument());

    for (const card of cards) {
      await within(card.content).findByText(/renew their strength/i);
      const renderer = card.content.querySelector<HTMLElement>('[data-slot="yv-bible-renderer"]');
      if (!renderer) throw new globalThis.Error(`${card.name} passage not rendered`);
      // Allow one line of the passage: the placeholder's stand-in text wraps a
      // little differently from real words, but a collapsed placeholder or a
      // wrong font size misses by more.
      const allowed = parseFloat(getComputedStyle(renderer).lineHeight);
      // Let AnimatedHeight (200ms) settle before measuring the loaded card.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await expect(Math.abs(card.height() - card.loadingHeight)).toBeLessThanOrEqual(allowed);
    }
  },
};
