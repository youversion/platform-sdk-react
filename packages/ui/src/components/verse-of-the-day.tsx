'use client';

import {
  getDayOfYear,
  usePassage,
  useTheme,
  useVerseOfTheDay,
  useVersion,
} from '@youversion/platform-react-hooks';
import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { YvComponentStyles } from '@/lib/yv-styles-components';
import { AnimatedHeight } from '@/components/animated-height';
import { BibleAppLogoLockup } from '@/components/bible-app-logo-lockup';
import { BibleTextPlaceholder } from '@/components/bible-text-placeholder';
import { Share } from '@/components/icons/share';
import { Votd } from '@/components/icons/votd';
import { Button } from '@/components/ui/button';
import { BibleTextView } from '@/components/verse';
import {
  DEFAULT_LICENSE_FREE_BIBLE_VERSION,
  getPassageAttribution,
  type Highlight,
  type TextDirection,
} from '@youversion/platform-core';
import { filterHighlightsForPassage } from '@/lib/highlight-projection';
import { useHighlightsControlledLatch } from '@/lib/use-highlights-controlled-latch';
import { useInterfaceDirection } from '@/lib/direction';
import { useResolvedScriptureDirection } from '@/lib/scripture-direction';
import { ReuseShadowBoundary, ShadowIsolationBoundary } from '@/lib/shadow-isolation';

export type VerseOfTheDayShareData = {
  /** Full share body: verse text, blank line, then reference (same as Web Share `text`). */
  text: string;
  /** Human-readable reference line, e.g. "John 3:16 NIV". */
  reference: string;
  /** Verse body only (DOM `innerText`), without the reference line. */
  verseText: string;
  /** Optional deep link; not populated today. */
  url?: string;
};

export type VerseOfTheDayProps = {
  /**
   * Sets the background color of the Verse Of the Day component.
   */
  background?: 'light' | 'dark';
  /**
   * The Bible version id to use, defaults to DEFAULT_LICENSE_FREE_BIBLE_VERSION.
   */
  versionId?: number;
  /**
   * The day of the year to use (1-366)
   */
  dayOfYear?: number;
  /**
   * Whether to show the sun icon.
   */
  showSunIcon?: boolean;
  /**
   * Whether to show the YouVersion Bible App attribution.
   */
  showBibleAppAttribution?: boolean;
  /**
   * Whether to show the share button.
   */
  showShareButton?: boolean;
  /**
   * When provided, called on share button click with serializable share data.
   * Suppresses the default Web Share API / clipboard flow. Use for React Native
   * or Expo DOM hosts that forward the payload across the native bridge.
   */
  onShare?: (data: VerseOfTheDayShareData) => void | Promise<void>;
  /**
   * The size of the card. Changing this will change the
   * size of the card and the font size of the text.
   */
  size?: 'default' | 'lg';
  /**
   * When provided (including `[]`), paints these highlights on Verse of the
   * Day (controlled mode, no fetch). Use for React Native or Expo DOM hosts
   * that already own highlight data — pass `[]` while loading or signed out
   * so the WebView does not fetch. Mode is latched at this component's first
   * mount, including while today's verse is still loading. Nothing paints
   * until today's passage is known; overlapping ranges are clipped to that
   * passage.
   *
   * Omit the prop for self-contained paint: when the user is signed
   * in, has granted the `highlights` permission, and highlights are live,
   * matching verses are fetched and painted. A first render of `undefined`
   * latches self-contained (fetch when eligible), not "never paint".
   */
  highlights?: Highlight[];
  scriptureDirection?: TextDirection;
};

type VerseOfTheDayImplementationProps = VerseOfTheDayProps & {
  isHighlightsControlled: boolean;
};

function clipHighlightsToPassage(
  highlights: Highlight[] | undefined,
  passageId: string | undefined,
): Highlight[] | undefined {
  if (highlights === undefined) {
    return undefined;
  }
  if (!passageId) {
    return [];
  }
  return filterHighlightsForPassage(highlights, passageId);
}

function buildVerseOfTheDayShareData(
  verseEl: HTMLElement,
  referenceText: string,
): VerseOfTheDayShareData {
  const verseText = verseEl.innerText;
  const text = referenceText ? `${verseText}\n\n${referenceText}` : verseText;
  return { text, reference: referenceText, verseText };
}

async function share({
  title,
  text,
  url,
  errorMessage,
}: {
  title?: string;
  text: string;
  url?: string;
  errorMessage: string;
}) {
  if (navigator.share) {
    try {
      await navigator.share({
        text,
        url,
        title,
      });
    } catch {
      // Silently fail
    }
  } else if (!(await copyTextToClipboard(text))) {
    alert(errorMessage);
  }
}

function VerseOfTheDayImplementation({
  background,
  dayOfYear,
  versionId = DEFAULT_LICENSE_FREE_BIBLE_VERSION,
  showSunIcon = true,
  showShareButton = true,
  showBibleAppAttribution = true,
  onShare,
  size = 'default',
  highlights,
  scriptureDirection,
  isHighlightsControlled,
}: VerseOfTheDayImplementationProps): React.ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  const interfaceDirection = useInterfaceDirection();
  const day = React.useMemo(() => dayOfYear || getDayOfYear(new Date()), [dayOfYear]);
  const verseRef = React.useRef<HTMLDivElement>(null);
  const { data, loading: loadingVerseOfTheDay, error: errorVerseOfTheDay } = useVerseOfTheDay(day);
  const {
    passage,
    loading: loadingPassage,
    error: errorPassage,
  } = usePassage({
    versionId,
    usfm: data?.passage_id || '',
    options: {
      enabled: !loadingVerseOfTheDay && !errorVerseOfTheDay && !!data?.passage_id,
    },
  });
  const resolvedScriptureDirection = useResolvedScriptureDirection(
    passage?.content,
    scriptureDirection,
  );
  const { version, loading: loadingVersion } = useVersion(versionId);
  const providerTheme = useTheme();
  const theme = background || providerTheme;

  const isLoading = loadingPassage || loadingVerseOfTheDay || loadingVersion;
  const attribution =
    !isLoading && !errorPassage && !errorVerseOfTheDay && version
      ? getPassageAttribution(version)
      : null;
  const fontSize = size === 'default' ? 16 : 20;
  const fontFamily = size === 'default' ? 'var(--yv-font-sans)' : 'var(--yv-font-serif)';

  // Latched at this component's first mount, not at BibleTextView's. VOTD
  // delays mounting the child until load finishes; latching only there would
  // treat a highlights array that arrived during load as "present on first
  // mount" and paint, which BibleReader.Root would ignore.
  const hostHighlights = isHighlightsControlled ? (highlights ?? []) : undefined;
  const clippedHighlights = clipHighlightsToPassage(hostHighlights, data?.passage_id);

  let referenceText = '';
  if (passage?.reference && version?.localized_abbreviation) {
    referenceText = `${passage?.reference} ${version?.localized_abbreviation}`;
  } else if (passage?.reference) {
    referenceText = passage?.reference;
  }

  const handleShareVerse = async () => {
    if (!verseRef.current) {
      return;
    }
    const shareData = buildVerseOfTheDayShareData(verseRef.current, referenceText);
    if (onShare) {
      try {
        await onShare(shareData);
      } catch {
        // Silently fail — mirror navigator.share dismiss/cancel in share()
      }
      return;
    }
    await share({ text: shareData.text, errorMessage: t('unableToShare') });
  };

  return (
    <>
      <YvComponentStyles />
      <section
        data-yv-sdk
        data-yv-theme={theme}
        data-size={size}
        dir={interfaceDirection}
        className={
          'yv:data-[size=lg]:p-8 yv:data-[size=default]:p-4 yv:*:shrink-0 yv:font-sans yv:flex yv:flex-col yv:w-full yv:grow yv:p-4 yv:rounded-2xl yv:bg-card yv:box-border'
        }
      >
        <div className="yv:card-content yv:@container yv:flex yv:flex-col yv:gap-3">
          {/*
            In a narrow card (such as 200% zoom on a phone), the icon and share
            button share the top row and the eyebrow and reference take the full
            width below, so words break only when wider than the whole card.
          */}
          <div className="yv:flex yv:flex-wrap yv:items-center yv:gap-2 yv:text-black yv:dark:text-white">
            {showSunIcon ? (
              <div data-slot="card-icon" className="yv:self-start">
                <Votd className="yv:shrink-0 yv:h-10 yv:w-10" />
              </div>
            ) : null}
            <div className="yv:grow yv:basis-0 yv:min-w-0 yv:flex yv:flex-col yv:@max-[13rem]:order-last yv:@max-[13rem]:basis-full">
              <p
                data-slot="eyebrow"
                className={
                  'trim-both yv:text-muted-foreground yv:uppercase yv:text-xs yv:font-medium yv:select-none'
                }
              >
                {t('verseOfTheDay')}
              </p>
              {(referenceText || isLoading) && !errorPassage && !errorVerseOfTheDay ? (
                // The reference aligns with the eyebrow in the interface's
                // direction; only its text runs in the Scripture's direction.
                // While loading, an empty line keeps the reference's place.
                <p
                  data-slot="reference"
                  className="yv:text-black yv:dark:text-white yv:font-medium yv:text-sm yv:[overflow-wrap:break-word]"
                >
                  <bdi dir={resolvedScriptureDirection}>{referenceText || '\u00a0'}</bdi>
                </p>
              ) : null}
            </div>
            {showShareButton ? (
              <div data-slot="card-action" className="yv:shrink-0 yv:ms-auto yv:self-start">
                <Button
                  aria-label={t('share')}
                  // Press feedback on touch-down: touch has no hover.
                  className={cn(
                    size === 'lg' ? 'yv:-me-3' : 'yv:-me-2',
                    'yv:motion-safe:active:scale-[0.97]',
                  )}
                  onClick={() => void handleShareVerse()}
                  disabled={!!(errorPassage || errorVerseOfTheDay)}
                  size="icon"
                  variant="ghost"
                >
                  <Share className="yv:h-6! yv:w-6!" />
                </Button>
              </div>
            ) : null}
          </div>

          <AnimatedHeight>
            {isLoading ? (
              <BibleTextPlaceholder
                fontFamily={fontFamily}
                fontSize={fontSize}
                label={t('loadingVerseAriaLabel')}
              />
            ) : (
              <ReuseShadowBoundary>
                <BibleTextView
                  ref={verseRef}
                  theme={theme}
                  reference={data?.passage_id || ''}
                  versionId={versionId}
                  fontSize={fontSize}
                  fontFamily={fontFamily}
                  showVerseNumbers={false}
                  passageState={{
                    passage,
                    loading: isLoading,
                    error: errorPassage || errorVerseOfTheDay || null,
                  }}
                  highlights={clippedHighlights}
                  scriptureDirection={scriptureDirection}
                />
              </ReuseShadowBoundary>
            )}
          </AnimatedHeight>

          {/* While loading, one empty line keeps the copyright's place. */}
          {attribution || (isLoading && !errorPassage && !errorVerseOfTheDay) ? (
            <p
              data-slot={attribution ? 'copyright' : undefined}
              aria-hidden={attribution ? undefined : true}
              dir={resolvedScriptureDirection}
              className="yv:whitespace-pre-line yv:text-[0.625rem] yv:leading-[1.2] yv:font-semibold yv:text-muted-foreground"
            >
              <bdi dir="auto">{attribution?.text ?? '\u00a0'}</bdi>
            </p>
          ) : null}

          {showBibleAppAttribution ? (
            <div
              className={
                'yv:grid yv:grid-cols-1 yv:mt-4 yv:justify-between yv:items-center yv:gap-2 yv:w-full'
              }
            >
              <BibleAppLogoLockup data-slot="attribution" className="yv:justify-self-end" />
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}

/**
 * A Verse of the Day card component with customizable options.
 *
 * @example
 * ```tsx
 * <VerseOfTheDay
 *   versionId={3034}
 *   showSunIcon={true}
 *   showShareButton={false}
 *   showBibleAppAttribution={true}
 *   size={size}
 * />
 * ```
 */
export function VerseOfTheDay(props: VerseOfTheDayProps): React.ReactElement {
  // Capture the public component's first render, before its client-only shadow
  // content mounts in a passive effect.
  const isHighlightsControlled = useHighlightsControlledLatch(props.highlights, 'VerseOfTheDay');

  return (
    <ShadowIsolationBoundary theme={props.background} portalStrategy="local-top-layer">
      <VerseOfTheDayImplementation {...props} isHighlightsControlled={isHighlightsControlled} />
    </ShadowIsolationBoundary>
  );
}
