import type { Meta, StoryObj } from '@storybook/react-vite';

import { useState } from 'react';
import { expect, within } from 'storybook/test';
import { waitFor } from '../test/storybook-dom';
import { BookOpenIcon } from './icons/book-open';
import { GlobeIcon } from './icons/globe';
import { FlameIcon } from './icons/flame';
import { ClockBackIcon } from './icons/clock-back';
import { VerseActionPopover, type VerseActionPopoverItem } from './verse-action-popover';

const icon = (Icon: typeof BookOpenIcon) => <Icon className="yv:size-5" />;

/**
 * Host labels arrive already localized, so a bar can mix short built-ins with
 * long translated or descriptive custom actions. Each item stresses one case.
 */
const DATASETS = {
  /** What most apps show: no `actionItems`. */
  default: undefined,
  demo: [
    'highlights',
    'copy',
    'share',
    { id: 'custom', label: 'Custom Action', icon: icon(FlameIcon), onSelect: () => {} },
  ],
  worstCase: [
    'highlights',
    'copy',
    // German compound words have no break opportunity.
    {
      id: 'prayer-list',
      label: 'Zur Gebetsanliegenliste hinzufügen',
      icon: icon(BookOpenIcon),
      onSelect: () => {},
    },
    'share',
    // Stacked Vietnamese diacritics are clipped by a tight line box.
    { id: 'plan', label: 'Thêm vào kế hoạch đọc', icon: icon(ClockBackIcon), onSelect: () => {} },
    // A descriptive English action longer than two short lines.
    {
      id: 'discussion',
      label: 'Add these verses to tomorrow’s small-group discussion',
      icon: icon(GlobeIcon),
      onSelect: () => {},
    },
    { id: 'pin', label: 'Pin', icon: icon(FlameIcon), onSelect: () => {} },
  ],
} satisfies Record<string, readonly VerseActionPopoverItem[] | undefined>;

type VerseActionLabelsProps = {
  data: keyof typeof DATASETS;
  theme?: 'light' | 'dark';
};

function VerseActionLabels({ data, theme }: VerseActionLabelsProps): React.ReactNode {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <div className="yv:pb-48 yv:text-center">
      <span ref={setAnchor} className="yv-v" style={{ color: 'gray' }}>
        In the beginning was the Word.
      </span>
      <VerseActionPopover
        open={anchor !== null}
        onOpenChange={() => {}}
        activeHighlights={new Set()}
        selectedVerses={[1]}
        highlightedVerses={{}}
        anchorElement={anchor}
        actionItems={DATASETS[data]}
        includeSave
        onHighlight={() => {}}
        onClearHighlight={() => {}}
        onSave={() => {}}
        onCopy={() => {}}
        onShare={() => {}}
        theme={theme}
      />
    </div>
  );
}

const meta = {
  title: 'Components/VerseActionPopover',
  component: VerseActionLabels,
  parameters: { layout: 'centered' },
  argTypes: {
    data: {
      control: 'inline-radio',
      options: Object.keys(DATASETS),
      description: 'Action items passed through `actionItems`.',
    },
  },
  render: (args, { globals }) => (
    <VerseActionLabels {...args} theme={globals.theme === 'dark' ? 'dark' : 'light'} />
  ),
} satisfies Meta<typeof VerseActionLabels>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Built-in actions only, as most apps show the bar. */
export const Default: Story = { args: { data: 'default' } };

/** Long, translated, and very short host labels side by side. */
export const LongCustomLabels: Story = {
  tags: ['integration'],
  args: { data: 'worstCase' },
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'Verse actions',
    });
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const actions = within(dialog);
    const centerY = (element: Element) => {
      const { top, height } = element.getBoundingClientRect();
      return top + height / 2;
    };
    const copy = actions.getByRole('button', { name: 'Copy' });
    const discussion = actions.getByRole('button', {
      name: 'Add these verses to tomorrow’s small-group discussion',
    });
    const label = discussion.lastElementChild;
    if (!copy.firstElementChild || !label) throw new Error('Action button parts missing');
    const lineHeight = Number.parseFloat(getComputedStyle(label).lineHeight);

    await waitFor(async () => {
      // The long label wraps to two clamped lines instead of widening the bar.
      await expect(label.getBoundingClientRect().height).toBe(lineHeight * 2);
      // Its box hugs its longest visible line, so the gaps beside it match the others.
      const range = label.ownerDocument.createRange();
      range.selectNodeContents(label);
      const visibleLines = Array.from(range.getClientRects()).filter(
        (line) => line.top < label.getBoundingClientRect().bottom,
      );
      const widest = Math.max(...visibleLines.map((line) => line.width));
      await expect(label.getBoundingClientRect().width - widest).toBeLessThan(1);
    });
    // A taller button grows downward: icons stay level, and the swatches and divider
    // stay centered on a one-line button.
    for (const button of actions.getAllByRole('button').filter((b) => !b.closest('[role=group]'))) {
      if (!button.firstElementChild) throw new Error('Action icon missing');
      await expect(centerY(button.firstElementChild)).toBeCloseTo(
        centerY(copy.firstElementChild),
        0,
      );
    }
    await expect(centerY(actions.getByRole('group', { name: 'Highlight colors' }))).toBeCloseTo(
      centerY(copy),
      0,
    );
    await expect(discussion).toHaveAttribute('title', discussion.getAttribute('aria-label'));
    await expect(copy).not.toHaveAttribute('title');
  },
};
