'use client';

import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { usePassage, useTheme } from '@youversion/platform-react-hooks';
import {
  createContext,
  useContext,
  forwardRef,
  memo,
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ExclamationCircle } from '@/components/icons/exclamation-circle';
import { Footnote } from '@/components/icons/footnote';
import { LoaderIcon } from '@/components/icons/loader';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getBibleTextErrorMessage } from '@/lib/bible-text-error';
import { useVersionFilterWarning } from '@/lib/use-version-filter-warning';
import { YvComponentStyles } from '@/lib/yv-styles-components';
import { YvReaderStyles } from '@/lib/yv-styles-reader';
import { cn } from '@/lib/utils';
import { readerFontStack, type FontFamily } from '@/lib/verse-html-utils';

import type { Highlight, Note, TextDirection } from '@youversion/platform-core';
import { transformBibleHtml } from '@youversion/platform-core/browser';
import {
  chapterScopeForHighlightPaint,
  clipUsfmForHighlightPaint,
} from '@/lib/highlight-projection';
import type { BibleReaderReference } from './bible-reader-navigation';
import { useHighlightsControlledLatch, warnOnce } from '@/lib/use-highlights-controlled-latch';
import { highlightFillColorMix, highlightMixP } from '@/lib/highlight-colors';
import { useScriptureHighlightPaint } from '@/lib/use-scripture-highlight-paint';
import { useInterfaceDirection } from '@/lib/direction';
import { useHydrationSafeScriptureDirection } from '@/lib/scripture-direction';
import { ReuseShadowBoundary, ShadowIsolationBoundary } from '@/lib/shadow-isolation';
import { isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { getIndicatorVerse, useBibleNoteIndicators } from './use-bible-note-indicators';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
type ResolvedScriptureDirection = TextDirection | 'auto';

function getFootnoteMarker(index: number): string {
  const base = LETTERS.length;
  if (base === 0) return String(index + 1);
  let value = index;
  let marker = '';
  do {
    marker = LETTERS[value % base] + marker;
    value = Math.floor(value / base) - 1;
  } while (value >= 0);
  return marker;
}

export type FootnoteData = {
  verseNum: string;
  notes: string[];
  verseHtml: string;
  reference?: string;
};

/** A visual background displayed behind a verse number. */
export type VerseIndicator = {
  /** Accessible name of the indicator button, localized by the host. */
  label: string;
  /** Inline styles for the visible background; keep it contrasting with the verse text. */
  style?: CSSProperties;
};

export type VerseIndicatorProps = {
  /**
   * Return a mark for a displayed verse, or undefined to leave its number
   * unchanged. The reader shows the mark when verse numbers are visible.
   */
  getVerseIndicator?: (reference: BibleReaderReference) => VerseIndicator | undefined;
  /** Handle indicator activation. When omitted, marks are decorative. */
  onVerseIndicatorPress?: (reference: BibleReaderReference) => void;
};

type VerseHtmlIndicatorProps = VerseIndicatorProps & {
  indicatorChapter?: BibleReaderReference;
};

/**
 * Props for {@link FootnoteContent}.
 *
 * Security: `notes` and `verseHtml` are injected as HTML without further
 * sanitization. Pass only output from `transformBibleHtml` (or HTML that went
 * through an equivalent allowlist sanitizer); never pass raw API or user HTML.
 */
export type FootnoteContentProps = FootnoteData & {
  scriptureDirection?: TextDirection;
  fontSize?: number;
  theme?: 'light' | 'dark';
  hasVerseContext?: boolean;
};

function FootnoteContentImplementation({
  verseNum,
  notes,
  verseHtml,
  reference,
  fontSize,
  theme,
  hasVerseContext,
  scriptureDirection,
}: FootnoteContentProps): React.ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const verseReference = reference ? `${reference}:${verseNum}` : t('verseLabel', { verseNum });
  const showVerseContext = hasVerseContext ?? verseHtml.length > 0;

  return (
    <>
      <YvComponentStyles />
      <YvReaderStyles />
      <div data-yv-sdk data-yv-theme={theme} dir={scriptureDirection ?? 'auto'}>
        <div className="yv:p-3 yv:overflow-y-auto yv:bg-background yv:text-foreground">
          {showVerseContext && (
            <>
              <div className="yv:font-bold yv:mb-2">
                <bdi dir="auto">{verseReference}</bdi>
              </div>
              <div
                className="yv:mb-3 yv:font-serif yv:*:font-serif"
                style={{ fontSize: fontSize ? `${fontSize}px` : '1.25rem' }}
                // Caller must pass sanitized HTML; see FootnoteContentProps.
                dangerouslySetInnerHTML={{ __html: verseHtml }}
              />
            </>
          )}
          <ul className="yv:list-none yv:p-0 yv:m-0 yv:space-y-1">
            {notes.map((note, index) => {
              const marker = getFootnoteMarker(index);
              return (
                <li
                  key={marker}
                  className="yv:flex yv:gap-2 yv:text-xs yv:border-b yv:border-solid yv:border-border yv:py-2"
                >
                  <span>{marker}.</span>
                  {/* Caller must pass sanitized HTML; see FootnoteContentProps. */}
                  <span data-slot="yv-bible-note" dangerouslySetInnerHTML={{ __html: note }} />
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </>
  );
}

export function FootnoteContent(props: FootnoteContentProps): React.ReactElement {
  const providerTheme = useTheme();
  const resolvedTheme = props.theme ?? providerTheme;

  return (
    <ShadowIsolationBoundary theme={resolvedTheme}>
      <FootnoteContentImplementation {...props} theme={resolvedTheme} />
    </ShadowIsolationBoundary>
  );
}

type VerseFootnoteData = {
  verseNum: string;
  el: Element;
  notes: string[];
  verseHtml: string;
  hasVerseContext: boolean;
  direction?: TextDirection;
};

type PassageResult = ReturnType<typeof usePassage>;

export type BibleTextViewPassageState = {
  passage: PassageResult['passage'];
  loading: PassageResult['loading'];
  error: PassageResult['error'];
};

/**
 * Builds verse HTML for the footnote popover by cloning verse wrappers from the live DOM.
 * Strips headings and verse labels, replaces footnote anchors with superscript markers.
 */
function getVerseHtmlFromDom(container: HTMLElement, verseNum: string): string {
  const wrappers = container.querySelectorAll(`.yv-v[v="${verseNum}"]`);
  if (!wrappers.length) return '';

  const parts: string[] = [];
  let noteIdx = 0;

  wrappers.forEach((wrapper, i) => {
    if (i > 0) parts.push(' ');
    const clone = wrapper.cloneNode(true);
    if (!isElementFromOwnerDocument(clone, wrapper, 'Element')) return;
    clone.querySelectorAll('.yv-h, .yv-vlbl, .va').forEach((el) => el.remove());
    clone.querySelectorAll('[data-verse-footnote]').forEach((anchor) => {
      const sup = wrapper.ownerDocument.createElement('sup');
      sup.className = 'yv:text-muted-foreground';
      sup.textContent = getFootnoteMarker(noteIdx++);
      anchor.replaceWith(sup);
    });
    parts.push(clone.innerHTML);
  });

  return parts.join('');
}

/**
 * Rec. 601 luma. Dark fills (e.g. `000000`) need light text in light mode;
 * the six SDK palette colors all sit above this cutoff.
 */
export function isDarkHighlightHex(hex: string): boolean {
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
}

/**
 * Extracts clean prose for a verse from the rendered DOM: concatenates every
 * `.yv-v[v="N"]` wrapper (a verse can span multiple, e.g. poetry) with verse
 * numbers (`.yv-vlbl` / `.va`), headings (`.yv-h`), and footnote markers
 * (`[data-verse-footnote]`) stripped. Used to build Copy / Share text.
 */
export function getCleanVerseText(container: HTMLElement, verseNum: number): string {
  const wrappers = container.querySelectorAll(`.yv-v[v="${verseNum}"]`);
  if (!wrappers.length) return '';

  const parts: string[] = [];
  wrappers.forEach((wrapper) => {
    const clone = wrapper.cloneNode(true);
    if (!isElementFromOwnerDocument(clone, wrapper, 'Element')) return;
    clone
      .querySelectorAll('.yv-h, .yv-vlbl, .va, [data-verse-footnote]')
      .forEach((el) => el.remove());
    const text = (clone.textContent || '').trim();
    if (text) parts.push(text);
  });

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

const VerseFootnoteButton = memo(function VerseFootnoteButton({
  verseNum,
  notes,
  verseHtml,
  hasVerseContext,
  reference,
  fontSize,
  theme,
  onFootnotePress,
  isHighlighted,
  direction,
}: {
  verseNum: string;
  notes: string[];
  verseHtml: string;
  hasVerseContext: boolean;
  reference?: string;
  fontSize?: number;
  theme: 'light' | 'dark';
  onFootnotePress?: (data: FootnoteData) => void;
  isHighlighted?: boolean;
  direction?: TextDirection;
}) {
  const { t } = useTranslation(undefined, { i18n });

  // Over a highlight fill the muted gray marker clashes with saturated fills, so
  // it inherits the verse body text color (matching the recolored verse label);
  // otherwise it keeps its default muted-gray marker color.
  const iconClassName = cn(
    'yv:inline-flex yv:align-middle yv:cursor-pointer yv:select-none yv:touch-manipulation yv:ms-1!',
    isHighlighted ? 'yv:text-inherit' : 'yv:text-(--yv-gray-20)',
  );

  if (onFootnotePress) {
    return (
      <button
        aria-label={t('footnoteAriaLabel')}
        type="button"
        className={iconClassName}
        onClick={() => onFootnotePress({ verseNum, notes, verseHtml, reference })}
      >
        <Footnote className="yv:size-[1.5em]" />
      </button>
    );
  }

  return (
    <Popover>
      <PopoverTrigger data-yv-sdk data-yv-theme={theme} asChild>
        <button aria-label={t('footnoteAriaLabel')} type="button" className={iconClassName}>
          <Footnote className="yv:size-[1.5em]" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="yv:flex yv:flex-col yv:bg-background yv:p-0 yv:sm:w-sm yv:overflow-none yv:rounded-2xl yv:border-0 yv:shadow-lg"
        heading={t('footnotesHeading')}
        theme={theme}
      >
        <div className="yv:max-h-[33svh] yv:overflow-y-auto">
          <ReuseShadowBoundary>
            <FootnoteContent
              verseNum={verseNum}
              notes={notes}
              verseHtml={verseHtml}
              hasVerseContext={hasVerseContext}
              reference={reference}
              fontSize={fontSize}
              theme={theme}
              scriptureDirection={direction}
            />
          </ReuseShadowBoundary>
        </div>
      </PopoverContent>
    </Popover>
  );
});

/**
 * Displays a verse-unavailable error message as one alert region: a circular
 * exclamation icon and the status-aware message.
 *
 * The "Error" label lives in the BibleCard header slot, not here, so this block
 * stays a single sentence.
 *
 * `role="alert"` implies `aria-live="assertive"`, so the explicit
 * `aria-live="polite"` is not redundant: it holds the announcement down to
 * polite. Keep it. `VerseOfTheDay` renders this block on page load, and an
 * assertive announcement would interrupt whatever the screen reader is saying.
 * The icon is decorative, so it is hidden from screen readers.
 */
function VerseUnavailableMessage({ message }: { message: string }): React.ReactElement {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="yv:flex yv:items-center yv:justify-center yv:gap-2.5 yv:px-3 yv:py-2.5 yv:text-foreground"
    >
      <ExclamationCircle className="yv:size-5 yv:shrink-0 yv:text-foreground" aria-hidden="true" />
      <p className="yv:m-0 yv:text-[13px] yv:font-medium yv:leading-tight">{message}</p>
    </div>
  );
}

const StandaloneNoteIndicatorContext = createContext<{
  onPress: BibleTextViewProps['onNoteIndicatorPress'];
} | null>(null);

type IndicatorPortalTargets = {
  chapter: BibleReaderReference;
  labels: Map<number, Element>;
};

function VerseIndicatorPortals({
  chapter,
  labels,
  getVerseIndicator,
  onVerseIndicatorPress,
}: IndicatorPortalTargets & VerseIndicatorProps) {
  return Array.from(labels, ([verse, label]) => {
    const reference = { versionId: chapter.versionId, passageId: `${chapter.passageId}.${verse}` };
    const indicator = getVerseIndicator?.(reference);
    if (!indicator) return null;
    return createPortal(
      <VerseNumberIndicator
        indicator={indicator}
        onPress={onVerseIndicatorPress && (() => onVerseIndicatorPress(reference))}
      />,
      label,
      verse,
    );
  });
}

// Standalone markers keep one portal tree; BibleReader supplies its own indicators.
function NoteIndicatorPortals({
  chapter,
  labels,
  highlightedVerses,
  onPress,
  getVerseIndicator,
  onVerseIndicatorPress,
}: IndicatorPortalTargets & {
  highlightedVerses: Record<number, string>;
  onPress: BibleTextViewProps['onNoteIndicatorPress'];
} & VerseIndicatorProps) {
  const notes = useBibleNoteIndicators({
    versionId: chapter.versionId,
    chapterPassageId: chapter.passageId,
    highlightedVerses,
    enabled: !!onPress && !getVerseIndicator,
  });
  function handlePress(reference: BibleReaderReference) {
    const verse = getIndicatorVerse(reference);
    if (verse === null) return;
    const matching = notes.getSavedNotes([verse]);
    if (matching.length > 0)
      onPress?.(
        reference,
        matching.map(({ note }) => note),
      );
  }
  return (
    <VerseIndicatorPortals
      chapter={chapter}
      labels={labels}
      getVerseIndicator={getVerseIndicator ?? notes.getVerseIndicator}
      onVerseIndicatorPress={getVerseIndicator ? onVerseIndicatorPress : handlePress}
    />
  );
}

function VerseNumberIndicator({
  indicator,
  onPress,
}: {
  indicator: VerseIndicator;
  onPress?: () => void;
}) {
  const targetClassName =
    'yv:absolute yv:z-10 yv:left-1/2 yv:[inset-block-start:50%] yv:-translate-x-1/2 yv:-translate-y-1/2 yv:[inline-size:calc(100%+0.75em)] yv:[block-size:1.75em] yv:[min-inline-size:24px] yv:[min-block-size:24px] yv:rounded-[0.2em]';
  const mark = (
    <span
      aria-hidden="true"
      data-slot="verse-indicator-mark"
      className="yv:pointer-events-none yv:absolute yv:-inset-[0.2em] yv:rounded-[0.2em] yv:bg-primary/15"
      style={indicator.style}
    />
  );
  return (
    <>
      {mark}
      {onPress && (
        <button
          type="button"
          data-slot="verse-indicator"
          aria-label={indicator.label}
          className={cn(
            targetClassName,
            'yv:cursor-pointer yv:focus-visible:outline-2 yv:focus-visible:outline-ring',
          )}
          onClick={onPress}
        />
      )}
    </>
  );
}

function BibleTextHtml({
  html,
  reference,
  fontSize,
  theme,
  selectedVerses = [],
  onVerseSelect,
  highlightedVerses = {},
  onFootnotePress,
  indicatorChapter,
  getVerseIndicator,
  onVerseIndicatorPress,
  direction,
  directionOverride,
}: VerseHtmlIndicatorProps & {
  html: string;
  reference?: string;
  fontSize?: number;
  theme?: 'light' | 'dark';
  selectedVerses?: number[];
  onVerseSelect?: (verses: number[]) => void;
  highlightedVerses?: Record<number, string>;
  onFootnotePress?: (data: FootnoteData) => void;
  direction?: ResolvedScriptureDirection;
  directionOverride?: TextDirection;
}) {
  const standaloneNotes = useContext(StandaloneNoteIndicatorContext);
  const contentRef = useRef<HTMLDivElement>(null);
  const passageRootDirectionsRef = useRef(new Map<Element, string | null>());
  const [footnoteData, setFootnoteData] = useState<VerseFootnoteData[]>([]);
  const [indicatorTargets, setIndicatorTargets] = useState<{
    html: string;
    scope: string;
    labels: Map<number, Element>;
  } | null>(null);
  const providerTheme = useTheme();
  const currentTheme = theme || providerTheme;
  const indicatorScope =
    indicatorChapter && (getVerseIndicator || standaloneNotes?.onPress)
      ? `${indicatorChapter.versionId}:${indicatorChapter.passageId}`
      : null;

  // Set innerHTML and extract footnote data from the DOM.
  // Portals need stable element references, so we set innerHTML manually.
  useLayoutEffect(() => {
    if (!contentRef.current) return;
    contentRef.current.innerHTML = html;

    passageRootDirectionsRef.current = new Map(
      Array.from(contentRef.current.children, (root) => [root, root.getAttribute('dir')]),
    );
  }, [html]);

  useLayoutEffect(() => {
    if (indicatorScope === null || !contentRef.current) {
      setIndicatorTargets(null);
      return;
    }
    const labels = new Map<number, Element>();
    for (const verse of contentRef.current.querySelectorAll('.yv-v[v]')) {
      const verseNum = parseInt(verse.getAttribute('v') ?? '', 10);
      if (!verseNum || labels.has(verseNum)) continue;
      const label = verse.querySelector('.yv-vlbl') ?? verse.querySelector('.va');
      if (!label) continue;
      let anchor = label.querySelector('[data-slot="verse-number-anchor"]');
      if (!anchor) {
        anchor = label.ownerDocument.createElement('span');
        anchor.setAttribute('data-slot', 'verse-number-anchor');
        anchor.className = 'yv:relative yv:has-[[data-slot=verse-indicator-mark]]:text-foreground';
        const digits = label.ownerDocument.createElement('span');
        digits.className = 'yv:pointer-events-none yv:relative yv:z-20';
        digits.append(...label.childNodes);
        anchor.append(digits);
        label.append(anchor);
        // Center on the number itself; keep its trailing spacing outside the anchor.
        const walker = label.ownerDocument.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
        let lastText: Node | null = null;
        for (let text = walker.nextNode(); text; text = walker.nextNode()) lastText = text;
        const spacing = lastText?.textContent?.match(/\s+$/)?.[0];
        if (lastText && spacing) {
          lastText.textContent = (lastText.textContent ?? '').slice(0, -spacing.length);
          label.append(spacing);
        }
      }
      labels.set(verseNum, anchor);
    }
    setIndicatorTargets({ html, scope: indicatorScope, labels });
  }, [html, indicatorScope]);

  // An explicit consumer override owns each passage root while preserving
  // intentional nested bidi islands. Restore API-provided root directions when
  // the override is removed without replacing the passage DOM.
  useLayoutEffect(() => {
    if (!contentRef.current) return;
    passageRootDirectionsRef.current.forEach((originalDirection, root) => {
      if (directionOverride) {
        root.setAttribute('dir', directionOverride);
      } else if (originalDirection === null) {
        root.removeAttribute('dir');
      } else {
        root.setAttribute('dir', originalDirection);
      }
    });

    const anchors = contentRef.current.querySelectorAll('[data-verse-footnote]');

    // First pass: collect all notes per verse key
    const notesByKey = new Map<string, string[]>();
    anchors.forEach((el) => {
      const verseNum = el.getAttribute('data-verse-footnote');
      if (!verseNum) return;
      const content = el.getAttribute('data-verse-footnote-content') || '';
      const existing = notesByKey.get(verseNum);
      if (existing) existing.push(content);
      else notesByKey.set(verseNum, [content]);
    });

    // Second pass: create one entry per anchor (each anchor gets its own portal)
    const result: VerseFootnoteData[] = [];
    anchors.forEach((el) => {
      const verseNum = el.getAttribute('data-verse-footnote');
      if (!verseNum) return;
      const allNotes = notesByKey.get(verseNum) || [];
      const hasVerseContext = el.closest('.yv-v[v]') !== null;
      const verseHtml = hasVerseContext ? getVerseHtmlFromDom(contentRef.current!, verseNum) : '';
      const computedDirection = getComputedStyle(el).direction;
      const footnoteDirection =
        direction && direction !== 'auto' ? direction : computedDirection === 'rtl' ? 'rtl' : 'ltr';
      result.push({
        verseNum,
        el,
        notes: allNotes,
        verseHtml,
        hasVerseContext,
        direction: footnoteDirection,
      });
    });
    setFootnoteData(result);
  }, [html, direction, directionOverride]);

  // Toggle selection underline + paint highlight fills on verse wrappers.
  // A verse can map to multiple `.yv-v[v="N"]` wrappers; each is painted so the
  // highlight reads as one solid block across line/paragraph breaks.
  // Fill is color-mix(stored, --yv-background, --yv-highlight-mix-p):
  // light p = 1.00, dark p = 0.20. Theme flip updates p; the browser re-mixes
  // against the live surface token. In dark mode a highlighted verse's number
  // label inherits the body text so it stays legible; both are cleared on removal.
  useLayoutEffect(() => {
    if (!contentRef.current) return;
    const isDark = currentTheme === 'dark';
    contentRef.current.querySelectorAll('.yv-v[v]').forEach((el) => {
      if (!isElementFromOwnerDocument(el, el, 'HTMLElement')) return;
      const verseNum = parseInt(el.getAttribute('v') || '0', 10);
      el.classList.toggle('yv-v-selected', selectedVerses.includes(verseNum));
      const color = highlightedVerses[verseNum];
      const isHighlighted = Boolean(color);
      const fill = color ? highlightFillColorMix(color) : null;
      if (fill === null) el.style.removeProperty('background-color');
      else el.style.setProperty('background-color', fill);
      // Light mode paints fills at full strength. A dark non-palette hex
      // (YPE-4494) would sit under the reader's dark body text and go
      // illegible, so flip the wrapper to white; labels and footnote icons
      // inherit it. Palette fills stay on the default foreground. Dark mode
      // already uses light body text, so leave color unset there.
      el.style.color = color && !isDark && isDarkHighlightHex(color) ? '#ffffff' : '';
      // Over a highlight fill the muted label color clashes with saturated fills,
      // so the label inherits the verse body text color instead — the reader's
      // main text color in light mode, white/near-white in dark mode. Setting
      // `inherit` in both modes preserves the prior dark-mode-white behavior while
      // fixing the light-mode gray-on-fill clash. Unhighlighted labels reset to ''
      // so they keep their CSS muted color. Deliberate divergence from the Swift
      // SDK, which only recolors the label in dark mode.
      el.querySelectorAll('.yv-vlbl, .va').forEach((label) => {
        if (!isElementFromOwnerDocument(label, el, 'HTMLElement')) return;
        label.style.color = isHighlighted ? 'inherit' : '';
        const anchor = label.querySelector<HTMLElement>('[data-slot="verse-number-anchor"]');
        if (anchor) anchor.style.color = isHighlighted ? 'inherit' : '';
      });
    });
  }, [html, selectedVerses, highlightedVerses, currentTheme, indicatorScope]);

  // Not wrapped in useCallback — this component is not memoized, so the
  // handler always captures the latest selectedVerses via closure.
  const handleClick = onVerseSelect
    ? (e: React.MouseEvent<HTMLDivElement>) => {
        const target = e.target;
        if (!isElementFromOwnerDocument(target, e.currentTarget, 'Element')) return;
        const verseEl = target.closest('.yv-v[v]');
        if (!verseEl) return;
        const verseNum = parseInt(verseEl.getAttribute('v') || '0', 10);
        if (!verseNum) return;
        const newSelected = selectedVerses.includes(verseNum)
          ? selectedVerses.filter((v) => v !== verseNum)
          : [...selectedVerses, verseNum].sort((a, b) => a - b);
        onVerseSelect(newSelected);
      }
    : undefined;

  return (
    <>
      <div ref={contentRef} onClick={handleClick} />
      {footnoteData.map(({ verseNum, el, notes, verseHtml, hasVerseContext, direction }, index) =>
        createPortal(
          <VerseFootnoteButton
            verseNum={verseNum}
            notes={notes}
            verseHtml={verseHtml}
            hasVerseContext={hasVerseContext}
            reference={reference}
            fontSize={fontSize}
            theme={currentTheme}
            onFootnotePress={onFootnotePress}
            isHighlighted={Boolean(highlightedVerses[Number(verseNum)])}
            direction={direction}
          />,
          el,
          `${verseNum}-${index}`,
        ),
      )}
      {indicatorChapter &&
        indicatorTargets?.html === html &&
        indicatorTargets.scope === indicatorScope &&
        (standaloneNotes?.onPress ? (
          <NoteIndicatorPortals
            chapter={indicatorChapter}
            labels={indicatorTargets.labels}
            highlightedVerses={highlightedVerses}
            onPress={standaloneNotes.onPress}
            getVerseIndicator={getVerseIndicator}
            onVerseIndicatorPress={onVerseIndicatorPress}
          />
        ) : (
          <VerseIndicatorPortals
            chapter={indicatorChapter}
            labels={indicatorTargets.labels}
            getVerseIndicator={getVerseIndicator}
            onVerseIndicatorPress={onVerseIndicatorPress}
          />
        ))}
    </>
  );
}

/**
 * Represents a single verse with its number, text, and optional size.
 */
type VerseProps = {
  /**
   * The reference of the verse.
   */
  number: number;
  /**
   * The text content of the verse.
   */
  text: string;
  /**
   * The visual size of the verse.
   */
  size?: 'default' | 'lg';
};

type VerseHtmlProps = VerseHtmlIndicatorProps & {
  html: string;
  fontFamily?: FontFamily;
  fontSize?: number;
  lineHeight?: number;
  showVerseNumbers?: boolean;
  renderNotes?: boolean;
  reference?: string;
  theme?: 'light' | 'dark';
  selectedVerses?: number[];
  onVerseSelect?: (verses: number[]) => void;
  highlightedVerses?: Record<number, string>;
  onFootnotePress?: (data: FootnoteData) => void;
  scriptureDirection?: TextDirection;
};

/**
 * Scripture text component.
 */
export const Verse = {
  /**
   * Renders a single verse with superscript number and text.
   *
   * @param props - The verse properties.
   * @param props.number - The verse number.
   * @param props.text - The verse text.
   * @param props.size - The size variant. Defaults to 'default'.
   * @returns The rendered verse element.
   */
  Text: ({ number, text, size = 'default' }: VerseProps): React.ReactElement => {
    if (size === 'lg') {
      return (
        <span className="yv:[&>p]:inline-block">
          <sup className="yv:text-muted-foreground yv:align-super yv:text-[0.6em]">{number}</sup>
          {'\u00a0'}
          {/* This spacing is intentional */}
          <span className="yv:font-serif! yv:text-xl yv:text-primary">{text}</span>
          {'\u00a0'}
          {/* This spacing is intentional */}
        </span>
      );
    }

    return (
      <span className="yv:[&>p]:inline-block">
        <sup className="yv:text-muted-foreground yv:align-super yv:text-[0.6em]">{number}</sup>
        {'\u00a0'}
        {/* This spacing is intentional */}
        <span className="yv:text-primary">{text}</span>
        {'\u00a0'}
        {/* This spacing is intentional */}
      </span>
    );
  },

  Html: forwardRef<HTMLDivElement, VerseHtmlProps>(
    (
      {
        html,
        fontFamily,
        fontSize,
        lineHeight,
        showVerseNumbers = true,
        renderNotes = true,
        reference,
        theme,
        selectedVerses,
        onVerseSelect,
        highlightedVerses,
        onFootnotePress,
        indicatorChapter,
        getVerseIndicator,
        onVerseIndicatorPress,
        scriptureDirection,
      }: VerseHtmlProps,
      ref,
    ): ReactNode => {
      // SSR safety: DOMParser doesn't exist during server render.
      // Idempotent — already-transformed HTML from getPassage is a no-op.
      const transformed = useMemo(
        () => (!globalThis.window ? { html } : transformBibleHtml(html)),
        [html],
      );
      const direction = useHydrationSafeScriptureDirection(
        scriptureDirection,
        transformed.direction,
      );
      const providerTheme = useTheme();
      const currentTheme = theme || providerTheme;
      type ReaderStyleVars = CSSProperties & {
        '--yv-reader-font-family'?: string;
        '--yv-reader-font-size'?: string;
        '--yv-reader-line-height'?: string | number;
        '--yv-highlight-mix-p'?: number;
      };
      const readerStyle: ReaderStyleVars = {
        '--yv-highlight-mix-p': highlightMixP(currentTheme === 'dark' ? 'dark' : 'light'),
      };
      if (fontFamily) readerStyle['--yv-reader-font-family'] = readerFontStack(fontFamily);
      if (fontSize) readerStyle['--yv-reader-font-size'] = `${fontSize}px`;
      if (lineHeight) readerStyle['--yv-reader-line-height'] = lineHeight;

      return (
        <section
          ref={ref}
          style={readerStyle}
          dir={direction}
          data-show-verse-numbers={showVerseNumbers}
          data-show-notes={renderNotes}
          data-slot="yv-bible-renderer"
          data-selectable={onVerseSelect ? 'true' : 'false'}
        >
          <BibleTextHtml
            html={transformed.html}
            reference={reference}
            fontSize={fontSize}
            theme={currentTheme}
            selectedVerses={selectedVerses}
            onVerseSelect={onVerseSelect}
            highlightedVerses={highlightedVerses}
            onFootnotePress={onFootnotePress}
            indicatorChapter={showVerseNumbers ? indicatorChapter : undefined}
            getVerseIndicator={getVerseIndicator}
            onVerseIndicatorPress={onVerseIndicatorPress}
            direction={direction}
            directionOverride={scriptureDirection}
          />
        </section>
      );
    },
  ),
};

export type BibleTextViewProps = VerseIndicatorProps & {
  reference: string;
  fontFamily?: FontFamily;
  fontSize?: number;
  lineHeight?: number;
  versionId: number;
  showVerseNumbers?: boolean;
  renderNotes?: boolean;
  theme?: 'light' | 'dark';
  selectedVerses?: number[];
  onVerseSelect?: (verses: number[]) => void;
  highlightedVerses?: Record<number, string>;
  /**
   * Host-supplied highlights in the core API shape. Presence of this prop
   * (including `[]`) latches **controlled mode** at first mount: verses are
   * projected from this list and nothing is fetched. Use this for React Native
   * or Expo DOM hosts that own highlight data (keep the token out of the
   * WebView) — pass `[]` while loading or signed out so the WebView does not
   * fetch.
   *
   * Omit the prop for **self-contained** paint: when the
   * user is signed in, has granted the `highlights` permission, and highlights
   * are live, matching verses are fetched and painted. A first render of
   * `undefined` latches self-contained (fetch when eligible), not "never paint".
   * A late `highlights` array after an omitted first render is ignored.
   *
   * BibleReader always passes {@link highlightedVerses} (even `{}`) and must
   * not fetch here. If both props are passed, `highlights` wins.
   */
  highlights?: Highlight[];
  passageState?: Partial<BibleTextViewPassageState>;
  onFootnotePress?: (data: FootnoteData) => void;
  /**
   * Opts in to Notes indicators for an account with `read_notes`. Receives the
   * tapped verse and all overlapping notes. A supplied `getVerseIndicator`
   * takes precedence.
   */
  onNoteIndicatorPress?: (reference: BibleReaderReference, notes: readonly Note[]) => void;
  scriptureDirection?: TextDirection;
};

type BibleTextViewImplementationProps = BibleTextViewProps & {
  isHighlightsControlled: boolean;
};

const BibleTextViewImplementation = forwardRef<HTMLDivElement, BibleTextViewImplementationProps>(
  (
    {
      reference,
      fontFamily,
      fontSize,
      lineHeight,
      versionId,
      showVerseNumbers,
      renderNotes,
      theme,
      selectedVerses,
      onVerseSelect,
      highlightedVerses,
      highlights,
      passageState,
      onFootnotePress,
      getVerseIndicator,
      onVerseIndicatorPress,
      scriptureDirection,
      isHighlightsControlled,
    },
    ref,
  ): React.ReactElement => {
    const { t } = useTranslation(undefined, { i18n });
    const interfaceDirection = useInterfaceDirection();
    const providerTheme = useTheme();
    const currentTheme = theme || providerTheme;
    useVersionFilterWarning(versionId);

    const didWarnDualHighlightPropsRef = useRef(false);
    if (isHighlightsControlled && highlightedVerses !== undefined) {
      warnOnce(
        didWarnDualHighlightPropsRef,
        'BibleTextView: both `highlights` and `highlightedVerses` were passed. `highlights` wins; `highlightedVerses` is ignored.',
      );
    }

    const hasProvidedPassageState = passageState !== undefined;

    const {
      passage: fetchedPassage,
      loading: fetchedLoading,
      error: fetchedError,
    } = usePassage({
      versionId,
      usfm: reference,
      include_headings: true,
      include_notes: true,
      options: {
        enabled: !hasProvidedPassageState,
      },
    });

    const currentPassage = hasProvidedPassageState ? passageState?.passage : fetchedPassage;
    const currentLoading = hasProvidedPassageState
      ? (passageState?.loading ?? false)
      : fetchedLoading;
    const currentError = hasProvidedPassageState ? (passageState?.error ?? null) : fetchedError;

    const chapterScope = useMemo(
      () =>
        chapterScopeForHighlightPaint({
          renderedPassageId: currentPassage?.id,
          requestedUsfm: reference,
          loading: currentLoading,
        }),
      [currentPassage?.id, reference, currentLoading],
    );
    const displayPassageId = useMemo(
      () =>
        clipUsfmForHighlightPaint({
          requestedUsfm: reference,
          renderedPassageId: currentPassage?.id,
          chapterScope,
        }),
      [reference, currentPassage?.id, chapterScope],
    );
    const paintedVerses = useScriptureHighlightPaint({
      highlights,
      isHighlightsControlled,
      highlightedVerses,
      versionId,
      chapterScope,
      displayPassageId,
    });
    const indicatorChapter =
      !currentLoading && currentPassage && chapterScope
        ? { versionId, passageId: `${chapterScope.book}.${chapterScope.chapter}` }
        : undefined;

    if (currentLoading && !currentPassage) {
      return (
        <>
          <YvComponentStyles />
          <YvReaderStyles />
          <div
            ref={ref}
            data-yv-sdk
            data-yv-theme={currentTheme}
            dir={interfaceDirection}
            role="status"
            aria-label={t('loadingPassageAriaLabel')}
            className="yv:flex yv:grow yv:items-center yv:justify-center"
          >
            <LoaderIcon
              className="yv:size-4 yv:animate-spin yv:text-muted-foreground"
              aria-hidden="true"
            />
          </div>
        </>
      );
    }

    if (currentError) {
      return (
        <>
          <YvComponentStyles />
          <YvReaderStyles />
          <div ref={ref} data-yv-sdk data-yv-theme={currentTheme} dir={interfaceDirection}>
            <VerseUnavailableMessage message={getBibleTextErrorMessage(currentError, t)} />
          </div>
        </>
      );
    }

    return (
      <>
        <YvComponentStyles />
        <YvReaderStyles />
        <div
          data-yv-sdk
          data-yv-theme={currentTheme}
          dir={interfaceDirection}
          className={cn(fetchedLoading || currentLoading ? 'yv:animate-pulse' : '')}
          aria-busy={currentLoading || undefined}
          style={currentLoading ? { pointerEvents: 'none' } : undefined}
        >
          <Verse.Html
            ref={ref}
            html={currentPassage?.content || ''}
            fontFamily={fontFamily}
            fontSize={fontSize}
            lineHeight={lineHeight}
            showVerseNumbers={showVerseNumbers}
            renderNotes={renderNotes}
            reference={currentPassage?.reference}
            theme={currentTheme}
            selectedVerses={selectedVerses}
            onVerseSelect={onVerseSelect}
            highlightedVerses={paintedVerses}
            onFootnotePress={onFootnotePress}
            indicatorChapter={indicatorChapter}
            getVerseIndicator={getVerseIndicator}
            onVerseIndicatorPress={onVerseIndicatorPress}
            scriptureDirection={scriptureDirection}
          />
        </div>
      </>
    );
  },
);
BibleTextViewImplementation.displayName = 'BibleTextViewImplementation';

/** A styled standalone Bible renderer with optional Notes indicators. */
export const BibleTextView = forwardRef<HTMLDivElement, BibleTextViewProps>((props, ref) => {
  // Capture controlled-highlight posture before the shadow content mounts.
  const isHighlightsControlled = useHighlightsControlledLatch(props.highlights, 'BibleTextView');
  const standaloneNotes = useMemo(
    () => ({ onPress: props.onNoteIndicatorPress }),
    [props.onNoteIndicatorPress],
  );
  return (
    <ShadowIsolationBoundary theme={props.theme} portalStrategy="local-top-layer">
      <StandaloneNoteIndicatorContext.Provider value={standaloneNotes}>
        <BibleTextViewImplementation
          {...props}
          ref={ref}
          isHighlightsControlled={isHighlightsControlled}
        />
      </StandaloneNoteIndicatorContext.Provider>
    </ShadowIsolationBoundary>
  );
});
BibleTextView.displayName = 'BibleTextView';
