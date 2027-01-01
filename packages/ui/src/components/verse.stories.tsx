import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import React from 'react';

import { transformBibleHtml } from '@youversion/platform-core/browser';
import { useTheme } from '@youversion/platform-react-hooks';

import {
  type BibleTextViewProps,
  BibleTextView,
  FootnoteContent,
  Verse,
  getCleanVerseText,
} from './verse';
import { VerseActionPopover } from './verse-action-popover';
import type { BibleReaderReference } from './bible-reader-navigation';
import { buildVerseShareText } from '@/lib/verse-share';
import { Button } from './ui/button';
import { XIcon } from '@/components/icons/x';
import {
  clickStoryElement,
  getBackgroundColorChannels,
  verifyNativeBrowserKey,
  waitForElement,
  waitForShadowContent,
  waitForShadowRoot,
} from '@/test/storybook-dom';
import { YvComponentStyles } from '@/lib/yv-styles-components';
import { YvReaderStyles } from '@/lib/yv-styles-reader';
import { ShadowRootHost } from '@/lib/shadow-root-host';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { checkMotionPreferences } from '@/test/storybook-motion';
import mockPassages from '@/test/mock-data/passages.json';

// USFM format: BOOK.CHAPTER or BOOK.CHAPTER.VERSE or BOOK.CHAPTER.VERSE-VERSE
const USFM_PATTERN = /^[A-Z1-4]{3}\.\d+(\.\d+(-\d+)?)?$/;

type DebouncedBibleTextViewProps = {
  reference: string;
  versionId: number;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  debounceMs?: number;
};

const MULTIPLE_FOOTNOTE_SINGLE_VERSE_HTML = `
  <div class="p">
    <span class="yv-v" v="51"></span><span class="yv-vlbl">51</span>He then added,
    <span class="wj">"Very truly I tell you,</span><span class="yv-n f"><span class="fr">1:51 </span><span class="ft">The Greek is plural.</span></span>
    <span class="wj">you</span><span class="yv-n f"><span class="fr">1:51 </span><span class="ft">The Greek is plural.</span></span>
    <span class="wj">will see heaven open."</span>
  </div>
`;

const INDENTED_PARAGRAPHS = [
  { marker: 'pi', indent: 1, marginEnd: 0.6 },
  { marker: 'pi1', indent: 1, marginEnd: 0.6 },
  { marker: 'ipi', indent: 1, marginEnd: 0.6 },
  { marker: 'pi2', indent: 2, marginEnd: 0 },
  { marker: 'pi3', indent: 3, marginEnd: 0 },
];

function indentedParagraphs(text: string) {
  return INDENTED_PARAGRAPHS.map(
    ({ marker }) => `<div class="${marker}">${marker}: ${text}</div>`,
  ).join('');
}

const SWIFT_TYPOGRAPHY_FIXTURE_HTML = `
  <div class="imt1">The Gospel According to John</div><div class="imt2">The Word Became Flesh</div>
  ${['imte', 'imte1', 'imte2']
    .map(
      (marker) => `
    <div class="${marker}">Title <span class="it">italic</span> <span class="bd">bold</span> <span class="pn">regular</span></div>
    <div class="p">Following prose.</div>
  `,
    )
    .join('')}
  <div class="imt3">The witness of John</div><div class="is1">Jesus, the Lamb of God</div>
  <div class="imq">“Look, the Lamb of God, who takes away the sin of the world!”</div><div class="lh">The first disciples</div>
  <div class="li">Andrew followed Jesus.</div><div class="lim">Simon was called Peter.</div><div class="lf">They stayed with him that day.</div>
  <div class="mt1">John</div><div class="mt2">The Good News</div>
  <div class="p">An indented paragraph before a heading.</div><div class="r yv-h">See also Genesis 1:1</div><div class="sr">John 1:1–5</div>
  <div class="yv-h r">John 1:1–5</div><div class="cls">Grace be with you.</div>
  <div class="is1"><span class="rq">(Genesis 1:1)</span><span class="va">1a</span></div>
  <div><span class="rq"><span class="pn">(Genesis 1:1)</span></span> <span class="em"><span class="bd">Word</span></span>
    <span class="qac">A</span> <span class="sig">John</span> <span class="litl">Selah</span>
    <span class="ref">John 1:1</span> <span class="wg">λόγος</span> <span class="wh">דָּבָר</span> <span class="ior">1–5</span> <span class="xta">Gen 1:1</span></div>
  <div><span class="rq"><span class="it">Nested italic</span></span> <span class="is1"><span class="bdit">Nested medium italic</span></span>
    <span class="bd"><span class="bk">Book</span> <span class="add">addition</span></span>
    <span class="tl">logos</span> <span class="fq">quoted</span> <span class="fqa">alternate</span> <span class="qt">quotation</span> <span class="qs">Selah</span>
    <span class="rq"><span class="ord">th</span></span> <span class="is1"><span class="sup">sup</span></span> <span class="fv">a</span></div>
  <div class="p" data-indent-fixture>
    Indented ancestor: each heading below clears this first-line indent.
    <div class="cl">cl: Chapter label</div><div class="d">d: Descriptive title</div>
    <div class="imt">imt: Introduction title</div><div class="imt1">imt1: Introduction title 1</div>
    <div class="imt2">imt2: Introduction title 2</div><div class="imt3">imt3: Introduction title 3</div>
    <div class="imt4">imt4: Introduction title 4</div><div class="imte">imte: Introduction ending</div>
    <div class="imte1">imte1: Introduction ending 1</div><div class="imte2">imte2: Introduction ending 2</div>
    <div class="iot">iot: Introduction outline</div><div class="is">is: Introduction section</div>
    <div class="is1">is1: Introduction section 1</div><div class="is2">is2: Introduction section 2</div>
    <div class="mr">mr: Major section reference</div><div class="ms">ms: Major section</div>
    <div class="ms1">ms1: Major section 1</div><div class="ms2">ms2: Major section 2</div>
    <div class="ms3">ms3: Major section 3</div><div class="ms4">ms4: Major section 4</div>
    <div class="mt1">mt1: Main title 1</div><div class="mt2">mt2: Main title 2</div>
    <div class="pc">pc: Centered paragraph</div><div class="qc">qc: Centered poetry</div>
    <div class="r">r: Parallel reference</div><div class="s">s: Section heading</div>
    <div class="s1">s1: Section heading 1</div><div class="s2">s2: Section heading 2</div>
    <div class="s3">s3: Section heading 3</div><div class="s4">s4: Section heading 4</div>
    <div class="sr">sr: Section reference</div>
  </div>
  <div class="mt">mt: Main title</div><div class="cd">cd: Chapter description</div><div class="yv-h cd">yv-h cd: Heading description</div>
  <div class="iot">Outline</div><div class="io">io: Outline</div><div class="io1">io1: Outline 1</div><div class="io2">io2: Outline 2</div>
  <div class="io3">io3: Outline 3</div><div class="io4">io4: Outline 4</div>
  ${indentedParagraphs('This indented paragraph continues onto another line so the first line and the remaining lines can be compared at every reading width.')}
  <div class="imi">imi: Indented introduction paragraph that wraps onto a second line to show the indent.</div>
  <div class="ipq">ipq: Introduction quote that wraps onto a second line to show the first-line indent.</div>
  <div class="ipr">ipr: Right-aligned introduction</div><div class="pr">pr: Right-aligned paragraph</div>
  <div class="ie">Mokomi:</div><div class="iex">Bwɛndi Bopele bokoma Matayo…</div>
  <div class="ie"></div><div class="ie">   </div><div class="ie">&nbsp;</div>
  <div class="ie">Esika ekoma ibo:</div><div class="iex">Introduction before two blank lines.</div>
  <div class="ib"></div><div class="ib">   </div>
  <div class="ib">This introduction continues across several lines so the next paragraph should begin below the last word of the wrapped text.</div>
  <div class="q1">Stanza one</div><div class="b"></div><div class="q1">Stanza two</div><div class="qd">qd: Hebrew note</div>
  <div class="lim1">lim1: Embedded list entry</div>
  <div class="p"><span class="k">k: keyword</span> <span class="sls">sls: secondary</span> <span class="iqt">iqt: quoted</span></div>
  <div class="po">Dear children,</div><div class="p"><span class="yv-v" v="2"></span><span class="va">2a</span>
    In the beginning was the Word, and the Word was with God.
  </div>
`;

const SWIFT_TYPOGRAPHY_RTL_HTML = `
  <div class="mt1">בְּרֵאשִׁית</div><div class="p"><span class="yv-v" v="1"><span class="yv-vlbl">1</span><span class="va">1א</span>
  בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃</span></div>
  <div class="io1">io1: רָאשֵׁי פְּרָקִים</div><div class="io2">io2: רָאשֵׁי פְּרָקִים</div>
  ${indentedParagraphs('הפסקה הזאת ארוכה מספיק כדי להמשיך לשורה נוספת וכך אפשר להשוות את תחילת השורה הראשונה לתחילת השורות הבאות בכל רוחב קריאה.')}
  <div class="imi">imi: הַקְדָּמָה מוּזַחַת שֶׁנִּמְשֶׁכֶת לְשׁוּרָה שְׁנִיָּה כְּדֵי לְהַרְאוֹת אֶת הַהֲזָחָה</div>
  <div class="ipq">ipq: צִיטוּט בַּהַקְדָּמָה שֶׁנִּמְשָׁךְ לְשׁוּרָה שְׁנִיָּה כְּדֵי לְהַרְאוֹת הֲזָחַת שׁוּרָה רִאשׁוֹנָה</div>
  <div class="lim1">lim1: פְּרִיט רְשִׁימָה</div>
  <div class="ipr">ipr: מְיֻשָּׁר לַסּוֹף</div><div class="pr">pr: מְיֻשָּׁר לַסּוֹף</div>
`;

function DebouncedBibleTextView({
  reference,
  versionId,
  fontFamily,
  fontSize,
  lineHeight,
  debounceMs = 500,
}: DebouncedBibleTextViewProps): React.ReactElement | null {
  const [debouncedReference, setDebouncedReference] = React.useState(() => {
    const trimmed = reference.trim();
    if (trimmed === '') return '';
    return USFM_PATTERN.test(reference) ? reference : '';
  });
  const [debouncedVersionId, setDebouncedVersionId] = React.useState(() => {
    return Number.isInteger(versionId) && versionId > 0 ? versionId : 0;
  });
  const [isInvalid, setIsInvalid] = React.useState(() => {
    const trimmed = reference.trim();
    if (trimmed === '') return false;
    return !USFM_PATTERN.test(reference) || !(Number.isInteger(versionId) && versionId > 0);
  });

  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (reference.trim() === '') {
        setDebouncedReference('');
        setIsInvalid(false);
        return;
      }

      const isValidReference = USFM_PATTERN.test(reference);
      const isValidVersionId = Number.isInteger(versionId) && versionId > 0;

      if (isValidReference) {
        setDebouncedReference(reference);
      } else {
        setDebouncedReference('');
      }

      setIsInvalid(!isValidReference || !isValidVersionId);
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [reference, versionId, debounceMs]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      const isValidVersionId = Number.isInteger(versionId) && versionId > 0;
      if (isValidVersionId) {
        setDebouncedVersionId(versionId);
      } else {
        setDebouncedVersionId(0);
      }

      const trimmed = reference.trim();
      if (trimmed === '') {
        setIsInvalid(false);
      } else {
        const isValidReference = USFM_PATTERN.test(reference);
        setIsInvalid(!isValidReference || !isValidVersionId);
      }
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [versionId, reference, debounceMs]);

  if (isInvalid) {
    return (
      <div style={{ color: 'red', padding: '1rem' }}>Incorrect USFM reference: {reference}</div>
    );
  }

  if (debouncedReference.trim() === '') {
    return null;
  }

  return (
    <BibleTextView
      reference={debouncedReference}
      versionId={debouncedVersionId}
      fontFamily={fontFamily}
      fontSize={fontSize}
      lineHeight={lineHeight}
    />
  );
}

const meta = {
  title: 'Components/BibleTextView',
  component: BibleTextView,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
  argTypes: {
    theme: {
      table: {
        disable: true,
      },
    },
    reference: {
      control: 'text',
      description: 'USFM reference (e.g., "JHN.3.16", "JHN.3.16-17", "JHN.3")',
    },
    versionId: {
      control: 'number',
      description: 'Bible version ID (e.g., 206 for WEB)',
    },
    fontFamily: {
      control: 'text',
      description: 'Font family for the Bible text',
    },
    fontSize: {
      control: { type: 'range', min: 12, max: 36, step: 1 },
      description: 'Font size in pixels',
    },
    lineHeight: {
      control: { type: 'range', min: 1.375, max: 2, step: 0.125 },
      description: 'Line height',
    },
    renderNotes: {
      control: 'boolean',
    },
  },
} satisfies Meta<typeof BibleTextView>;

export default meta;

type Story = StoryObj<typeof meta>;

export const SingleVerse: Story = {
  args: {
    reference: 'JHN.3.16',
    versionId: 111,
    renderNotes: true,
  },
  tags: ['integration'],
  play: async ({ canvasElement }) => {
    const canvas = within(await waitForShadowContent(await waitForShadowRoot(canvasElement)));

    await waitFor(async () => {
      await expect(await canvas.findByText(/for God so loved the world/i)).toBeInTheDocument();
    });
  },
};

export const RefreshingPassage: Story = {
  tags: ['integration'],
  args: {
    reference: 'JHN.1.51',
    versionId: 111,
    passageState: { passage: mockPassages['JHN.1.51'], loading: true, error: null },
  },
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const passage = await waitForElement<HTMLElement>(
      root,
      '[aria-busy="true"]',
      'Missing refreshing passage',
    );
    await expect(passage.querySelector('.yv-v')).toBeVisible();
    await checkMotionPreferences(async (reduced) => {
      await expect(getComputedStyle(passage).animationName).toBe(reduced ? 'none' : 'pulse');
    });
  },
};

export const VerseRange: Story = {
  args: {
    reference: 'JHN.3.16-17',
    versionId: 111,
    renderNotes: true,
  },
};

export const FullChapter: Story = {
  args: {
    reference: 'JHN.3',
    versionId: 111,
    renderNotes: true,
  },
};

export const ControlledHighlights: Story = {
  args: {
    reference: 'JHN.1',
    versionId: 111,
    highlights: [
      { version_id: 111, passage_id: 'JHN.1.1', color: 'fffe00' },
      { version_id: 111, passage_id: 'JHN.1.3-5', color: '5dff79' },
    ],
  },
};

export const RealAPI: Story = {
  render: (args) => <DebouncedBibleTextView {...args} />,
  args: {
    reference: 'JHN.1',
    versionId: 111,
    renderNotes: true,
    showVerseNumbers: true,
  },
  parameters: {
    msw: {
      handlers: [],
    },
  },
};

const NEXT_INDICATOR_PASSAGE = {
  id: 'JHN.2.1',
  reference: 'John 2:1',
  content:
    '<div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>On the third day a wedding took place at Cana in Galilee.</div>',
};

export const FootnoteInteraction: Story = {
  args: {
    reference: 'JHN.1.51',
    versionId: 111,
    renderNotes: true,
    showVerseNumbers: true,
    highlightedVerses: { 51: 'ffec5b' },
    getVerseIndicator: fn(({ passageId, versionId }: BibleReaderReference) => {
      if (versionId !== 111) return undefined;
      if (passageId === 'JHN.1.51') {
        return {
          label: 'Open marker for John 1:51',
          style: { backgroundColor: 'rgb(118, 45, 175)' },
        };
      }
      if (passageId === 'JHN.2.1') return { label: 'Open marker for John 2:1' };
      return undefined;
    }),
    onVerseIndicatorPress: fn(),
    onVerseSelect: fn(),
    passageState: {
      passage: mockPassages['JHN.1.51'],
      loading: false,
      error: null,
    },
  },
  tags: ['integration', 'shadow-dom', 'cross-browser'],
  render: function IndicatorPassage(args) {
    const [showNext, setShowNext] = React.useState(false);
    const [rtl, setRtl] = React.useState(false);
    return (
      <div style={{ inlineSize: 235 }}>
        <button type="button" onClick={() => setShowNext(true)}>
          Show John 2:1
        </button>
        <button type="button" onClick={() => setRtl(!rtl)}>
          Toggle Scripture direction
        </button>
        <BibleTextView
          {...args}
          scriptureDirection={rtl ? 'rtl' : 'ltr'}
          reference={showNext ? NEXT_INDICATOR_PASSAGE.id : args.reference}
          passageState={showNext ? { passage: NEXT_INDICATOR_PASSAGE } : args.passageState}
        />
      </div>
    );
  },
  play: async ({ args, canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const content = await waitForShadowContent(root);
    const indicator = await within(content).findByRole('button', {
      name: 'Open marker for John 1:51',
    });
    const mark = indicator.parentElement?.querySelector('[data-slot="verse-indicator-mark"]');
    const verse = indicator.closest<HTMLElement>('.yv-v[v="51"]');
    if (!mark || !verse) throw new Error('Verse number marker not rendered');
    await document.fonts.ready;
    async function expectCentered(target: HTMLElement) {
      const label = target.closest('.yv-vlbl, .va');
      const background = target.parentElement?.querySelector('[data-slot="verse-indicator-mark"]');
      if (!label || !background) throw new Error('Verse label or indicator missing');
      const number = label.ownerDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT).nextNode();
      if (!number) throw new Error('Verse number missing');
      const range = label.ownerDocument.createRange();
      range.setStart(number, 0);
      range.setEnd(number, (number.textContent ?? '').trimEnd().length);
      const digits = range.getBoundingClientRect();
      const mark = background.getBoundingClientRect();
      await expect(
        Math.abs(digits.left + digits.width / 2 - mark.left - mark.width / 2),
      ).toBeLessThan(0.75);
      await expect(mark.left).toBeLessThanOrEqual(digits.left);
      await expect(mark.right).toBeGreaterThanOrEqual(digits.right);
      await expect(mark.top).toBeLessThanOrEqual(digits.top);
      await expect(mark.bottom).toBeGreaterThanOrEqual(digits.bottom);
      await expect(target.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
      await expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    }
    await expectCentered(indicator);
    const directionToggle = within(canvasElement).getByRole('button', {
      name: 'Toggle Scripture direction',
    });
    await clickStoryElement(directionToggle);
    await waitFor(() => expect(getComputedStyle(verse).direction).toBe('rtl'));
    await expectCentered(indicator);
    await clickStoryElement(directionToggle);
    await waitFor(() => expect(getComputedStyle(verse).direction).toBe('ltr'));

    await expect(verse.getClientRects().length).toBeGreaterThan(1);
    await expect(indicator.closest('[data-yv-theme="light"]')).toBeInTheDocument();
    await waitFor(() => expect(getBackgroundColorChannels(verse)).toEqual([255, 236, 91, 255]));
    await expect(mark).toBeVisible();
    await expect(getComputedStyle(mark).backgroundColor).toBe('rgb(118, 45, 175)');
    const visible = await waitFor(async () => {
      const bounds = mark.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2;
      const y = bounds.top + bounds.height / 2;
      await expect(
        Array.from(verse.getClientRects()).some(
          (line) => x > line.left && x < line.right && y > line.top && y < line.bottom,
        ),
      ).toBe(true);
      return bounds;
    });
    const hit = indicator.getBoundingClientRect();
    await expect(hit.width).toBeGreaterThan(visible.width);
    await expect(hit.height).toBeGreaterThan(visible.height);
    let indicatorPresses = 0;
    if (__YV_STORYBOOK_VITEST__) {
      const { server, userEvent: browserUserEvent } = await import('vitest/browser');
      if (server.provider === 'playwright') {
        const centerX = visible.left + visible.width / 2;
        const centerY = visible.top + visible.height / 2;
        await browserUserEvent.click(indicator, {
          timeout: 5000,
          position: {
            x: centerX - hit.left,
            y: centerY - hit.top,
          },
        });
        await expect(args.onVerseIndicatorPress).toHaveBeenCalledTimes(1);
        const position = { x: hit.width - 2, y: hit.height / 2 };
        const x = hit.left + position.x;
        const y = hit.top + position.y;
        await expect(x).toBeGreaterThan(visible.right);
        await expect(
          Array.from(verse.getClientRects()).some(
            (line) => x > line.left && x < line.right && y > line.top && y < line.bottom,
          ),
        ).toBe(true);
        await browserUserEvent.click(indicator, { position });
        indicatorPresses = 2;
        await expect(args.onVerseIndicatorPress).toHaveBeenCalledTimes(indicatorPresses);
        await expect(args.onVerseIndicatorPress).toHaveBeenCalledWith({
          versionId: 111,
          passageId: 'JHN.1.51',
        });
        await expect(args.onVerseSelect).not.toHaveBeenCalled();
      }
    }
    indicator.focus();
    await expect(root.activeElement).toBe(indicator);
    await verifyNativeBrowserKey('{Enter}', async () => {
      indicatorPresses += 1;
      await expect(args.onVerseIndicatorPress).toHaveBeenCalledTimes(indicatorPresses);
      await expect(args.onVerseIndicatorPress).toHaveBeenLastCalledWith({
        versionId: 111,
        passageId: 'JHN.1.51',
      });
      await expect(args.onVerseSelect).not.toHaveBeenCalled();
    });

    const footnoteButton = await waitForElement<HTMLButtonElement>(
      root,
      '[data-verse-footnote] button',
      'footnote button not rendered',
    );

    await clickStoryElement(footnoteButton);
    const overlay = await waitForElement<HTMLElement>(
      root,
      '[data-yv-shadow-local-overlay]',
      'footnote top layer not rendered',
    );
    const floating = within(overlay);

    await expect(await floating.findByRole('heading', { name: /footnotes/i })).toBeInTheDocument();
    await expect(await floating.findByText(/John 1:51/i)).toBeInTheDocument();
    const noteItem = await waitForElement<HTMLElement>(
      overlay,
      '[data-yv-sdk] ul li',
      'footnote item not rendered in the local overlay',
    );
    await expect(overlay).toContainElement(noteItem);
    await expect(root.querySelector('[data-yv-shadow-host]')).toBeNull();
    await expect(args.onVerseIndicatorPress).toHaveBeenCalledTimes(indicatorPresses);
    await expect(args.onVerseSelect).not.toHaveBeenCalled();

    await clickStoryElement(within(canvasElement).getByRole('button', { name: 'Show John 2:1' }));
    const nextIndicator = await within(content).findByRole('button', {
      name: 'Open marker for John 2:1',
    });
    await expect(args.getVerseIndicator).not.toHaveBeenCalledWith({
      versionId: 111,
      passageId: 'JHN.2.51',
    });
    await expect(args.getVerseIndicator).toHaveBeenCalledWith({
      versionId: 111,
      passageId: 'JHN.2.1',
    });
    await expectCentered(nextIndicator);
    const defaultMark = nextIndicator.parentElement?.querySelector(
      '[data-slot="verse-indicator-mark"]',
    );
    if (!defaultMark) throw new Error('Default indicator background missing');
    // The default background must leave the verse number readable.
    await expect(getBackgroundColorChannels(defaultMark)[3]).toBeLessThan(80);
    await clickStoryElement(directionToggle);
    await waitFor(() => expect(getComputedStyle(nextIndicator).direction).toBe('rtl'));
    await expectCentered(nextIndicator);
    await clickStoryElement(nextIndicator);
    await expect(args.onVerseIndicatorPress).toHaveBeenCalledTimes(indicatorPresses + 1);
    await expect(args.onVerseIndicatorPress).toHaveBeenLastCalledWith({
      versionId: 111,
      passageId: 'JHN.2.1',
    });
  },
};

export const MultipleFootnotesInSingleVerse: Story = {
  args: {
    reference: 'JHN.1.51',
    versionId: 111,
    renderNotes: true,
  },
  tags: ['integration'],
  render: () => (
    <div data-yv-sdk data-yv-theme="light">
      <Verse.Html html={MULTIPLE_FOOTNOTE_SINGLE_VERSE_HTML} renderNotes={true} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await waitFor(
      async () => {
        const footnoteButtons = canvasElement.querySelectorAll('[data-verse-footnote="51"] button');
        await expect(footnoteButtons.length).toBe(2);
      },
      { timeout: 5000 },
    );

    const footnoteButtons = canvasElement.querySelectorAll('[data-verse-footnote="51"] button');
    await expect(footnoteButtons.length).toBe(2);

    for (const button of footnoteButtons) {
      await expect(button.closest('.yv-v[v="51"]')).toBeInTheDocument();
    }

    const footnoteAnchors = canvasElement.querySelectorAll('[data-verse-footnote="51"]');
    await expect(footnoteAnchors.length).toBe(2);

    const firstAnchor = footnoteAnchors[0];
    const secondAnchor = footnoteAnchors[1];

    await expect(firstAnchor?.previousElementSibling?.textContent ?? '').toMatch(
      /very truly i tell you,/i,
    );
    await expect(firstAnchor?.nextElementSibling?.textContent ?? '').toMatch(/^you$/i);

    await expect(secondAnchor?.previousElementSibling?.textContent ?? '').toMatch(/^you$/i);
    await expect(secondAnchor?.nextElementSibling?.textContent ?? '').toMatch(
      /will see heaven open/i,
    );
  },
};

export const SwiftTypographyFixture: Story = {
  args: { reference: 'GEN.1', versionId: 111 },
  render: () => (
    <>
      <YvComponentStyles />
      <YvReaderStyles />
      <div data-yv-sdk data-yv-theme="light" className="yv:grid yv:gap-8 yv:lg:grid-cols-3">
        <section dir="ltr" className="yv:min-w-0">
          <h2 className="yv:font-sans yv:font-bold yv:mb-3">LTR</h2>
          <Verse.Html
            html={SWIFT_TYPOGRAPHY_FIXTURE_HTML}
            renderNotes={true}
            highlightedVerses={{ 2: '#f19c33' }}
          />
          <FootnoteContent
            verseNum="2"
            theme="light"
            verseHtml='Deterministic <span class="wj">words of Jesus</span> context.'
            notes={[
              '<span class="ft">The Greek is plural.</span><span class="fq">quoted text</span> <span class="fqa">alternate translation</span><span class="fp"><span class="fk">Word</span> <span class="fl">label</span> continues without an indent.</span>',
            ]}
          />
        </section>
        <section dir="rtl" className="yv:min-w-0">
          <h2 className="yv:font-sans yv:font-bold yv:mb-3">RTL</h2>
          <Verse.Html html={SWIFT_TYPOGRAPHY_RTL_HTML} showVerseNumbers={false} />
        </section>
        <section className="yv:min-w-0">
          <h2 className="yv:font-sans yv:font-bold yv:mb-3">Standalone HTML/CSS</h2>
          <div
            data-yv-sdk-bible-reader=""
            style={
              // SAFETY: CSSProperties omits custom properties; this is a valid CSS length variable.
              { '--yv-reader-font-size': '24px' } as React.CSSProperties
            }
            dangerouslySetInnerHTML={{
              __html: transformBibleHtml(SWIFT_TYPOGRAPHY_FIXTURE_HTML).html,
            }}
          />
        </section>
      </div>
    </>
  ),
  parameters: { layout: 'padded' },
  tags: ['integration'],
  play: async ({ canvasElement }) => {
    const readers = await waitFor(() => {
      const elements = canvasElement.querySelectorAll<HTMLElement>(
        '[data-slot="yv-bible-renderer"]',
      );
      if (elements.length !== 2) throw new Error('Expected both LTR and RTL readers to mount');
      return elements;
    });
    const ltr = readers[0]!;
    const rtl = readers[1]!;
    const style = (selector: string) => getComputedStyle(ltr.querySelector<HTMLElement>(selector)!);

    await expect(style('.imt1').fontSize).toBe('23.4px');
    await expect(style('.imt1').marginTop).toBe('20px');
    await expect(style('.r.yv-h').textIndent).toBe('0px');
    await expect(style('.r.yv-h').marginTop).toBe('0px');
    await expect(style('.imq').paddingInlineStart).toBe('20px');
    await expect(style('.li').paddingInlineStart).toBe('20px');
    await expect(style('.lf').marginTop).toBe('0px');
    await expect(style('.mt').textAlign).toBe('center');
    await expect(style('.io2').paddingInlineStart).toBe('30px');
    await expect(style('.b').minHeight).toBe(style('.b').lineHeight);
    await expect(style('.b').height).toBe(style('.b').lineHeight);
    await expect(style('.k').fontWeight).toBe('700');
    await expect(style('.rq').fontSize).toBe('16.6px');
    await expect(style('.is1 .rq').fontWeight).toBe('400');
    await expect(style('.is1 .va').fontSize).toBe('13px');
    await expect(style('.rq .pn').fontSize).toBe('20px');
    await expect(style('.rq .pn').fontStyle).toBe('normal');
    await expect(style('.em .bd').fontStyle).toBe('normal');
    await expect(style('.em .bd').fontWeight).toBe('700');
    await expect(style('.rq .it').fontSize).toBe('20px');
    await expect(style('.is1 .bdit').fontSize).toBe('20px');
    await expect(style('.is1 .bdit').fontWeight).toBe('500');
    await expect(style('.bd .bk').fontWeight).toBe('400');
    await expect(style('.bd .add').fontWeight).toBe('400');
    await expect(style('.rq .ord').fontSize).toBe('13px');
    await expect(style('.is1 .sup').fontSize).toBe('13px');
    await expect(style('.fv').fontSize).toBe('13px');
    await expect(style('.qac').fontSize).toBe('20px');
    await expect(style('.ref').fontStyle).toBe(style('.p').fontStyle);
    await expect(style('.va').display).toBe('inline');
    await expect(style('.yv-v .va').color).toBe(style('.yv-v').color);
    await expect(getComputedStyle(rtl.querySelector<HTMLElement>('.yv-vlbl')!).display).toBe(
      'none',
    );
    await expect(getComputedStyle(rtl).direction).toBe('rtl');
    await expect(getComputedStyle(rtl.querySelector<HTMLElement>('.va')!).display).toBe('none');
    await expect(style('.cls').textAlign).toBe('end');
    const references = ltr.querySelectorAll('.r.yv-h');
    await expect(getComputedStyle(references[0]!).fontWeight).toBe('500');
    await expect(getComputedStyle(references[1]!).fontWeight).toBe('500');

    const standalone = canvasElement.querySelector('[data-yv-sdk-bible-reader]')!;
    await expect(getComputedStyle(standalone.querySelector('.imt1')!).fontSize).toBe('28.08px');
    await expect(getComputedStyle(standalone.querySelector('.imt1')!).marginTop).toBe('24px');
    await expect(getComputedStyle(standalone.querySelector('.is1 .rq')!).fontSize).toBe('19.92px');
    await expect(getComputedStyle(standalone.querySelector('.is1 .va')!).fontSize).toBe('15.6px');

    for (const reader of [ltr, standalone]) {
      const line = getComputedStyle(reader.querySelector('.b')!).height;
      const [empty, whitespace, prose] = reader.querySelectorAll<HTMLElement>('.ib');
      for (const blank of [empty!, whitespace!]) {
        await expect(getComputedStyle(blank).height).toBe(line);
        await expect(blank.closest('[v], a')).toBeNull();
        await expect(blank.textContent?.trim()).toBe('');
        await expect(blank.childElementCount).toBe(0);
      }
      await expect(prose!.clientHeight).toBeGreaterThan(parseFloat(line));
      await expect(prose!.clientHeight).toBe(prose!.scrollHeight);
      const markers = reader.querySelectorAll('.ie');
      await expect(Array.from(markers, (marker) => getComputedStyle(marker).height)).toEqual([
        line,
        '0px',
        '0px',
        '0px',
        line,
      ]);
      await expect(reader.querySelectorAll('.ie + .iex')).toHaveLength(2);
    }

    for (const reader of [ltr, rtl, standalone]) {
      const start = reader === rtl ? 'right' : 'left';
      for (const { marker, indent, marginEnd } of INDENTED_PARAGRAPHS) {
        const paragraph = reader.querySelector(`.${marker}`)!;
        const css = getComputedStyle(paragraph);
        const em = parseFloat(css.fontSize);
        await expect(css.marginBlockStart).toBe('0px');
        await expect(parseFloat(css.marginBlockEnd)).toBeCloseTo(marginEnd * em);

        const range = document.createRange();
        range.selectNodeContents(paragraph);
        const edge = paragraph.getBoundingClientRect()[start];
        // The Latin marker and Hebrew prose produce separate fragments on the same line.
        const offsets = new Map<number, number>();
        for (const rect of Array.from(range.getClientRects())) {
          const offset = Math.abs(rect[start] - edge);
          offsets.set(rect.top, Math.min(offsets.get(rect.top) ?? Infinity, offset));
        }
        await expect(offsets.size).toBeGreaterThan(1);
        const [first, continuation] = offsets.values();
        await expect(first).toBeCloseTo((indent + 1) * em, 0);
        await expect(continuation).toBeCloseTo(indent * em, 0);
      }
    }

    for (const reader of [ltr, standalone]) {
      const bodySize = parseFloat(getComputedStyle(reader).fontSize);
      for (const marker of ['imte', 'imte1', 'imte2']) {
        const title = reader.querySelector(`.${marker}`)!;
        const subtitle = marker === 'imte2';
        const size = bodySize * (subtitle ? 1.3 : 1.6);
        const style = getComputedStyle(title);
        await expect(title).toBeVisible();
        await expect(style.textAlign).toBe('center');
        await expect(parseFloat(style.marginBlockStart)).toBeCloseTo(
          bodySize * (subtitle ? 0.5 : 1),
        );
        await expect(parseFloat(style.marginBlockEnd)).toBeCloseTo(
          bodySize * (subtitle ? 0.15 : 0.25),
        );
        for (const [run, weight, face] of [
          [title, subtitle ? '400' : '700', subtitle ? 'italic' : 'normal'],
          [title.querySelector('.it')!, '400', 'italic'],
          [title.querySelector('.bd')!, '700', 'normal'],
          [title.querySelector('.pn')!, '400', 'normal'],
        ] as const) {
          const font = getComputedStyle(run);
          await expect(parseFloat(font.fontSize)).toBeCloseTo(size);
          await expect(font.fontWeight).toBe(weight);
          await expect(font.fontStyle).toBe(face);
        }
        await expect(getComputedStyle(title.nextElementSibling!).fontSize).toBe(`${bodySize}px`);
      }

      const indented = reader.querySelector('[data-indent-fixture]')!;
      await expect(parseFloat(getComputedStyle(indented).textIndent)).toBeGreaterThan(0);
      await expect(indented.children.length).toBe(31);
      for (const heading of indented.children) {
        await expect(getComputedStyle(heading).textIndent).toBe('0px');
      }
    }

    const noteRoot = await waitFor(() => {
      const host = canvasElement.querySelector<HTMLElement>('[data-yv-shadow-host]');
      if (!host?.shadowRoot) throw new Error('footnote shadow root not mounted');
      return host.shadowRoot;
    });
    const note = noteRoot.querySelector<HTMLElement>('[data-slot="yv-bible-note"]')!;
    const noteStyle = getComputedStyle(note);
    const fpStyle = getComputedStyle(note.querySelector<HTMLElement>('.fp')!);
    await expect(noteStyle.fontSize).toBe('12px');
    await expect(noteStyle.userSelect).not.toBe('none');
    await expect(fpStyle.textIndent).toBe('0px');
    await expect(fpStyle.marginTop).toBe('0px');
    await expect(getComputedStyle(note.querySelector<HTMLElement>('.fk')!).fontWeight).toBe('500');
    await expect(getComputedStyle(note.querySelector<HTMLElement>('.fq')!).fontStyle).toBe(
      'italic',
    );
    await expect(getComputedStyle(note.querySelector<HTMLElement>('.fqa')!).fontWeight).toBe('400');
    const footnoteWordsOfJesus = noteRoot.querySelector('.wj');
    if (!(footnoteWordsOfJesus instanceof HTMLElement) || !footnoteWordsOfJesus.parentElement) {
      throw new Error('footnote verse words of Jesus not rendered');
    }
    await expect(getComputedStyle(footnoteWordsOfJesus).color).toBe('rgb(148, 0, 12)');
    await expect(getComputedStyle(footnoteWordsOfJesus.parentElement).color).toBe(noteStyle.color);
    await expect(noteStyle.color).not.toBe('rgb(148, 0, 12)');
  },
};

export const MixedVerseLabelSpacing: Story = {
  args: { reference: 'GEN.1', versionId: 111 },
  tags: ['integration'],
  render: () => {
    const raw =
      '<div><span class="yv-vlbl">1</span>Raw verse <span class="va">1a</span>Alternate label</div>';
    const transformed = transformBibleHtml(
      '<div><span class="yv-vlbl">2</span>Transformed verse <span class="va">2a</span>Alternate label</div>',
    ).html;
    const transformedLabels = transformBibleHtml(
      '<span class="yv-vlbl">3</span><span class="va">3a</span>',
    ).html;

    return (
      <>
        <YvComponentStyles />
        <YvReaderStyles />
        <div data-yv-sdk data-yv-sdk-bible-reader="">
          <div data-testid="raw-before" dangerouslySetInnerHTML={{ __html: raw }} />
          <div data-testid="transformed" dangerouslySetInnerHTML={{ __html: transformed }} />
          <div data-testid="raw-after" dangerouslySetInnerHTML={{ __html: raw }} />
          <div
            data-testid="transformed-labels"
            dangerouslySetInnerHTML={{ __html: transformedLabels }}
          />
        </div>
      </>
    );
  },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByTestId('raw-before');
    for (const fragment of ['raw-before', 'raw-after']) {
      const labels = canvasElement.querySelectorAll(
        `[data-testid="${fragment}"] :is(.yv-vlbl, .va)`,
      );
      await expect(labels.length).toBe(2);
      for (const label of labels) {
        await expect(label.textContent).not.toContain('\u00a0');
        await expect(getComputedStyle(label, '::after').content).toBe('"\u00a0"');
      }
    }
    for (const fragment of ['transformed', 'transformed-labels']) {
      const labels = canvasElement.querySelectorAll(
        `[data-testid="${fragment}"] :is(.yv-vlbl, .va)`,
      );
      await expect(labels.length).toBe(2);
      for (const label of labels) {
        await expect(label.textContent?.endsWith('\u00a0')).toBe(true);
        await expect(getComputedStyle(label, '::after').content).toBe('none');
      }
    }
  },
};

export const DarkMode: Story = {
  args: {
    reference: 'JHN.3.16',
    versionId: 111,
    renderNotes: true,
  },
  globals: {
    theme: 'dark',
  },
  render: (args) => <BibleTextView {...args} />,
};

export const FootnotePopoverThemeLight: Story = {
  args: {
    reference: 'JHN.1',
    versionId: 111,
    renderNotes: true,
    showVerseNumbers: true,
  },
  tags: ['integration'],
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    await waitFor(
      async () => {
        const footnoteButtons = root.querySelectorAll('[data-verse-footnote] button');
        await expect(footnoteButtons.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    const footnoteButtons = root.querySelectorAll('[data-verse-footnote] button');
    await expect(footnoteButtons.length).toBeGreaterThan(0);
    await expect(footnoteButtons[0]?.closest('[data-yv-theme="light"]')).toBeInTheDocument();

    await userEvent.click(footnoteButtons[0]!);

    await waitFor(async () => {
      const popover = root.querySelector('[data-slot="popover-content"]');
      await expect(popover).toBeInTheDocument();
      await expect(popover?.closest('[data-yv-theme="light"]')).toBeInTheDocument();
    });
  },
};

export const FootnotePopoverThemeDark: Story = {
  args: {
    reference: 'JHN.1',
    versionId: 111,
    renderNotes: true,
    showVerseNumbers: true,
  },
  globals: {
    theme: 'dark',
  },
  tags: ['integration'],
  render: (args) => <BibleTextView {...args} />,
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    await waitFor(
      async () => {
        const verseContainer = root.querySelector('[data-slot="yv-bible-renderer"]');
        await expect(verseContainer).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    await waitFor(
      async () => {
        const footnoteButtons = root.querySelectorAll('[data-verse-footnote] button');
        await expect(footnoteButtons.length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );

    const footnoteButtons = root.querySelectorAll('[data-verse-footnote] button');
    await expect(footnoteButtons.length).toBeGreaterThan(0);
    await expect(footnoteButtons[0]?.closest('[data-yv-theme="dark"]')).toBeInTheDocument();

    await userEvent.click(footnoteButtons[0]!);

    await waitFor(async () => {
      const popover = root.querySelector('[data-slot="popover-content"]');
      await expect(popover).toBeInTheDocument();
      await expect(popover?.closest('[data-yv-theme="dark"]')).toBeInTheDocument();
    });
  },
};

function VerseSelectionDemo(props: BibleTextViewProps) {
  const providerTheme = useTheme();
  const readerRef = React.useRef<HTMLDivElement>(null);
  // Captured as state (not a ref) so the popover's docking observer re-subscribes
  // once the scroll container mounts.
  const [scrollEl, setScrollEl] = React.useState<HTMLElement | null>(null);
  const [selectedVerses, setSelectedVerses] = React.useState<number[]>([]);
  const [highlightedVerses, setHighlightedVerses] = React.useState<Record<number, string>>({});
  const [popoverOpen, setPopoverOpen] = React.useState(false);
  const [anchorElement, setAnchorElement] = React.useState<HTMLElement | null>(null);
  const lastSelectionRef = React.useRef<number[]>([]);

  const activeHighlights = React.useMemo(
    () =>
      new Set(
        selectedVerses
          .map((verse) => highlightedVerses[verse])
          .filter((color): color is string => Boolean(color)),
      ),
    [selectedVerses, highlightedVerses],
  );

  const closeAndClear = () => {
    setPopoverOpen(false);
    setSelectedVerses([]);
    setAnchorElement(null);
    lastSelectionRef.current = [];
  };

  const handleVerseSelect = (verses: number[]) => {
    const added = verses.find((verse) => !lastSelectionRef.current.includes(verse));
    lastSelectionRef.current = verses;
    setSelectedVerses(verses);
    if (verses.length === 0) {
      setPopoverOpen(false);
      setAnchorElement(null);
      return;
    }
    const anchorVerse = added ?? Math.max(...verses);
    const wrappers = readerRef.current?.querySelectorAll(`.yv-v[v="${anchorVerse}"]`);
    const anchor = wrappers?.[wrappers.length - 1];
    setAnchorElement(anchor instanceof HTMLElement ? anchor : null);
    setPopoverOpen(true);
  };

  const handleHighlight = (color: string) => {
    setHighlightedVerses((prev) => {
      const next = { ...prev };
      for (const verse of selectedVerses) next[verse] = color;
      return next;
    });
    closeAndClear();
  };

  const handleClearHighlight = (color: string) => {
    setHighlightedVerses((prev) => {
      const next = { ...prev };
      for (const verse of selectedVerses) {
        if (next[verse] === color) delete next[verse];
      }
      return next;
    });
    const hasRemaining = selectedVerses.some((verse) => {
      const current = highlightedVerses[verse];
      return current && current !== color;
    });
    if (!hasRemaining) closeAndClear();
  };

  const buildText = () => {
    const reader = readerRef.current;
    if (!reader) return '';
    const textByVerse: Record<number, string> = {};
    for (const verse of selectedVerses) textByVerse[verse] = getCleanVerseText(reader, verse);
    return buildVerseShareText({
      verses: selectedVerses,
      textByVerse,
      bookName: 'John',
      chapter: 1,
      versionAbbreviation: 'NIV',
    });
  };

  const handleCopy = () => {
    void navigator.clipboard?.writeText(buildText());
    closeAndClear();
  };

  const handleShare = () => {
    const text = buildText();
    if (globalThis.navigator?.share instanceof Function) {
      navigator
        .share({ text })
        .then(() => closeAndClear())
        .catch(() => {
          // Cancelled or failed — keep open.
        });
      return;
    }
    void navigator.clipboard?.writeText(text);
    closeAndClear();
  };

  return (
    <ShadowRootHost portalStrategy="local-top-layer" theme={props.theme ?? providerTheme}>
      <ReuseShadowBoundary>
        <div
          data-yv-sdk
          className="yv:grid yv:grid-rows-[auto_1fr] yv:gap-4 yv:max-w-lg yv:h-svh yv:max-h-svh yv:overflow-hidden"
        >
          <div className="yv:flex yv:items-center yv:gap-2 yv:bg-secondary yv:py-2 yv:px-4 yv:rounded-sm yv:sticky yv:text-sm yv:text-muted-foreground">
            <p className="yv:flex-1">
              Selected: {selectedVerses.length > 0 ? selectedVerses.join(', ') : 'None'}
            </p>
            <Button
              disabled={!selectedVerses.length}
              type="button"
              size="icon"
              variant="outline"
              onClick={closeAndClear}
              className="yv:text-primary"
            >
              <XIcon className="yv:size-4" />
            </Button>
          </div>

          <div ref={setScrollEl} className="yv:h-full yv:overflow-y-auto">
            <BibleTextView
              ref={readerRef}
              renderNotes={true}
              {...props}
              selectedVerses={selectedVerses}
              onVerseSelect={handleVerseSelect}
              highlightedVerses={highlightedVerses}
            />
          </div>

          <VerseActionPopover
            open={popoverOpen && selectedVerses.length > 0}
            onOpenChange={(open) => (open ? setPopoverOpen(true) : closeAndClear())}
            activeHighlights={activeHighlights}
            anchorElement={anchorElement}
            scrollRoot={scrollEl}
            onHighlight={handleHighlight}
            onClearHighlight={handleClearHighlight}
            onCopy={handleCopy}
            onShare={handleShare}
            theme={props.theme ?? providerTheme}
          />
        </div>
      </ReuseShadowBoundary>
    </ShadowRootHost>
  );
}

export const VerseSelection: Story = {
  tags: ['integration'],
  parameters: {
    docs: {
      description: {
        story:
          'This regression fixture uses internal Shadow DOM composition so the verse action popover and its anchor share one root. It is not a public integration pattern; use BibleReader for supported verse selection and actions.',
      },
    },
  },
  args: {
    reference: 'JHN.1',
    versionId: 111,
    renderNotes: true,
  },
  argTypes: {
    theme: {
      table: {
        disable: true,
      },
    },
    selectedVerses: {
      table: {
        disable: true,
      },
    },
    onVerseSelect: {
      table: {
        disable: true,
      },
    },
    highlightedVerses: {
      table: {
        disable: true,
      },
    },
  },
  render: (props) => <VerseSelectionDemo {...props} />,
  play: async ({ canvasElement }) => {
    const writeText = fn();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const root = await waitForShadowRoot(canvasElement);
    const verse = await waitForElement<HTMLElement>(
      root,
      '.yv-v[v="1"]',
      'selectable verse not rendered',
    );
    await expect(verse.textContent).toContain('In the beginning was the Word');
    const nextVerse = root.querySelector<HTMLElement>('.yv-v[v="2"]')!;
    await document.fonts.ready;
    await expect(verse.getClientRects().length).toBeGreaterThan(1);

    const before = nextVerse.getBoundingClientRect();
    const beforeParagraph = nextVerse.parentElement!.getBoundingClientRect();
    const plain = getComputedStyle(verse);
    await expect(plain.paddingInlineStart).toBe('2px');
    await expect(plain.paddingInlineEnd).toBe('2px');
    await expect(plain.boxDecorationBreak).toBe('clone');

    await userEvent.click(verse);
    const dialog = await waitForElement<HTMLElement>(
      root,
      '[data-slot="verse-action-popover"]',
      'verse action popover did not share the scripture shadow root',
    );
    const swatches = within(dialog).getByRole('group', { name: /highlight colors/i });
    await userEvent.click(
      within(swatches).getAllByRole('button', { name: /^(add \w+|apply) highlight$/i })[0]!,
    );

    await waitFor(() => expect(verse.style.backgroundColor).not.toBe(''));
    const highlighted = getComputedStyle(verse);
    await expect(highlighted.paddingInlineStart).toBe('2px');
    await expect(highlighted.paddingInlineEnd).toBe('2px');
    await expect(highlighted.boxDecorationBreak).toBe('clone');
    await expect(highlighted.borderStartStartRadius).toBe('4px');
    await expect(highlighted.borderStartEndRadius).toBe('4px');
    await expect(highlighted.borderEndStartRadius).toBe('4px');
    await expect(highlighted.borderEndEndRadius).toBe('4px');
    const after = nextVerse.getBoundingClientRect();
    const afterParagraph = nextVerse.parentElement!.getBoundingClientRect();
    await expect(
      Math.abs(after.top - afterParagraph.top - (before.top - beforeParagraph.top)),
    ).toBeLessThan(1);
    await expect(
      Math.abs(after.left - afterParagraph.left - (before.left - beforeParagraph.left)),
    ).toBeLessThan(1);

    await userEvent.click(verse);
    const reopenedDialog = await waitForElement<HTMLElement>(
      root,
      '[data-slot="verse-action-popover"]',
      'verse action popover did not reopen in the scripture shadow root',
    );
    await userEvent.click(within(reopenedDialog).getByRole('button', { name: /copy/i }));

    await expect(writeText).toHaveBeenCalledOnce();
    await expect(writeText).toHaveBeenCalledWith(expect.stringContaining('In the beginning'));
  },
};
