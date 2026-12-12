'use client';

import { useRef, type CSSProperties } from 'react';
import {
  usePassage,
  useVersion,
  useTheme,
  type AudioBibleSelection,
} from '@youversion/platform-react-hooks';
import {
  DEFAULT_LICENSE_FREE_BIBLE_VERSION,
  getPassageAttribution,
  type Highlight,
  type TextDirection,
} from '@youversion/platform-core';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { BibleTextView, type FootnoteData } from './verse';
import { BibleAppLogoLockup } from './bible-app-logo-lockup';
import { BibleVersionPicker, type BibleVersionPickerPressData } from './bible-version-picker';
import { Button } from './ui/button';
import { BibleCardAudio, type BibleCardAudioOptions } from './bible-card-audio';
import { useControllableState } from '@radix-ui/react-use-controllable-state';
import { UNTITLED_SERIF_FONT } from '@/lib/verse-html-utils';
import { useDelayedLoading } from '@/lib/use-delayed-loading';
import { LoaderIcon } from './icons/loader';
import { AnimatedHeight } from './animated-height';
import { BibleTextPlaceholder } from './bible-text-placeholder';
import { useInterfaceDirection } from '@/lib/direction';
import { useResolvedScriptureDirection } from '@/lib/scripture-direction';
import { ReuseShadowBoundary, ShadowIsolationBoundary } from '@/lib/shadow-isolation';
import { useHighlightsControlledLatch } from '@/lib/use-highlights-controlled-latch';

export type { AudioBibleSelection, BibleCardAudioOptions };

type PassageResult = ReturnType<typeof usePassage>;
type VersionResult = ReturnType<typeof useVersion>;

export type BibleCardProps = {
  reference: string;
  versionId?: number;
  defaultVersionId?: number;
  onVersionChange?: (versionId: number) => void;
  background?: 'light' | 'dark';
  showVersionPicker?: boolean;
  onVersionPickerPress?: (data: BibleVersionPickerPressData) => void;
  /**
   * Opt in to Audio Bible playback for the displayed verse or verse range.
   * Set to false when leaving a host screen that keeps this card mounted.
   */
  audio?: boolean | BibleCardAudioOptions;
  /** Filter or reorder the complete catalog each time the card looks up audio. */
  audioBibleSelection?: AudioBibleSelection;
  onFootnotePress?: (data: FootnoteData) => void;
  /**
   * When provided (including `[]`), paints these highlights on the card
   * (controlled mode, no fetch). Use for React Native or Expo DOM hosts that
   * already own highlight data — pass `[]` while loading or signed out so the
   * WebView does not fetch.
   *
   * Omit the prop for self-contained paint: when the user is signed
   * in, has granted the `highlights` permission, and highlights are live, the
   * card fetches and paints matching verses. A first render of `undefined`
   * latches self-contained (fetch when eligible). Mode is latched at first
   * mount.
   *
   * Verse and range `reference`s clip host and fetched rows to that USFM, so a
   * highlight that runs past the card does not paint extra verses. Chapter-scope
   * references paint the whole chapter.
   */
  highlights?: Highlight[];
  /**
   * Caps the painted `<section>` shell. A number is CSS pixels. `'100%'` fills
   * the parent (Come and See / full-bleed) and keeps the 600px inner column.
   * Omit for 700. Full-bleed hosts must pass `'100%'`.
   * The section lifts the Bible renderer `65ch` measure so scripture fills
   * that inner column.
   */
  maxWidth?: number | '100%';
  scriptureDirection?: TextDirection;
};

type BibleCardSectionStyle = CSSProperties & {
  '--yv-reader-max-width': 'none';
};

type BibleCardImplementationProps = BibleCardProps & {
  initialVersionDefault: number;
  isHighlightsControlled: boolean;
};

/**
 * The "Error" label for the header slot.
 *
 * It matches `BibleCardHeaderReference` exactly. The card already renders an
 * `<h2>` in this slot for the passage reference, so this injects no new heading
 * level into the host page's outline. It carries no `role="alert"` and no
 * `aria-live`: the body block stays the single alert region, so screen readers
 * announce one alert.
 */
function BibleCardHeaderError(): React.ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <h2 className="yv:font-bold yv:tracking-widest yv:text-xs yv:uppercase yv:text-foreground">
      {t('error')}
    </h2>
  );
}

function BibleCardHeaderReference({
  passage,
  version,
  direction,
}: {
  passage: NonNullable<PassageResult['passage']>;
  version: VersionResult['version'];
  direction: TextDirection | 'auto';
}): React.ReactNode {
  return (
    <h2
      dir={direction}
      className="yv:min-w-0 yv:font-bold yv:tracking-widest yv:text-xs yv:uppercase yv:text-foreground yv:[overflow-wrap:break-word]"
    >
      {/* One isolate, like Verse of the Day's reference, so in right-to-left
          Scripture the abbreviation follows the reference instead of preceding it. */}
      <bdi dir="auto">
        {passage.reference} {version?.localized_abbreviation}
      </bdi>
    </h2>
  );
}

function BibleCardVersionPicker({
  versionId,
  onVersionChange,
  theme,
  onVersionPickerPress,
}: {
  versionId: number;
  onVersionChange: (id: number) => void;
  theme: 'light' | 'dark';
  onVersionPickerPress?: (data: BibleVersionPickerPressData) => void;
}): React.ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <BibleVersionPicker.Root
      onVersionChange={onVersionChange}
      versionId={versionId}
      background={theme}
      onVersionPickerPress={onVersionPickerPress}
    >
      <BibleVersionPicker.Trigger aria-label={t('changeBibleVersionAriaLabel')}>
        {({ version, loading }) => (
          <Button
            variant="secondary"
            className="yv:font-bold yv:text-xs yv:motion-safe:active:scale-[0.97]"
            disabled={loading}
            data-yv-theme={theme}
          >
            {/* At least as wide as a typical abbreviation, so the button keeps its width when the version arrives. */}
            <span className="yv:min-w-[3ch] yv:flex yv:justify-center">
              {loading ? (
                <LoaderIcon className="yv:size-4 yv:animate-spin" aria-hidden="true" />
              ) : (
                <bdi dir="auto">{version?.localized_abbreviation || t('selectVersion')}</bdi>
              )}
            </span>
          </Button>
        )}
      </BibleVersionPicker.Trigger>
      <BibleVersionPicker.Content />
    </BibleVersionPicker.Root>
  );
}

// A copyright longer than this many lines beside the logo moves the logo underneath.
const COPYRIGHT_LINES_BESIDE_LOGO = 4;
// An average copyright character is about 0.75ch wide (`ch` is the width of "0").
const COPYRIGHT_AVERAGE_CHAR_CH = 0.75;

function BibleCardFooter({ attribution }: { attribution?: string | null }): React.ReactNode {
  const text = attribution || '';
  const copyrightStyle: CSSProperties = {
    flexBasis: `${(text.length * COPYRIGHT_AVERAGE_CHAR_CH) / COPYRIGHT_LINES_BESIDE_LOGO}ch`,
  };
  return (
    <div className="yv:flex yv:flex-wrap yv:items-center yv:gap-x-4 yv:gap-y-2 yv:mt-4">
      {/*
        The copyright's flex basis is about the width it needs to fit in four
        lines. When that and the logo do not fit side by side, the logo wraps
        underneath and the copyright takes the full width, so a long copyright is
        never squeezed into a tall, narrow column. Copyright text can hold a bare
        URL; let it break so the logo stays in the card.
      */}
      <p
        style={copyrightStyle}
        className="yv:grow yv:min-w-0 yv:text-balance yv:text-muted-foreground yv:font-bold yv:text-[0.5rem] yv:leading-[1.2] yv:[overflow-wrap:anywhere]"
      >
        <bdi dir="auto">{text}</bdi>
      </p>

      <div className="yv:ms-auto">
        <BibleAppLogoLockup fontSize={12} />
      </div>
    </div>
  );
}

const BIBLE_CARD_DEFAULT_MAX_WIDTH_PX = 700;

function BibleCardImplementation({
  reference,
  versionId: controlledVersionId,
  onVersionChange,
  background,
  showVersionPicker = false,
  audio,
  audioBibleSelection,
  onVersionPickerPress,
  onFootnotePress,
  highlights,
  maxWidth = BIBLE_CARD_DEFAULT_MAX_WIDTH_PX,
  scriptureDirection,
  initialVersionDefault,
  isHighlightsControlled,
}: BibleCardImplementationProps): React.ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const interfaceDirection = useInterfaceDirection();
  // Controlled only when both versionId + onVersionChange are provided.
  // versionId alone seeds uncontrolled state, preserving backwards compatibility
  // with consumers who use the version picker without an onChange handler.
  const isControlled = controlledVersionId !== undefined && onVersionChange !== undefined;

  const [versionNum, setVersionNum] = useControllableState({
    prop: isControlled ? controlledVersionId : undefined,
    defaultProp: initialVersionDefault,
    onChange: onVersionChange,
  });
  const { version } = useVersion(versionNum);
  const {
    passage,
    loading: passageLoading,
    error: passageError,
  } = usePassage({
    versionId: versionNum,
    usfm: reference,
    include_headings: true,
    include_notes: true,
  });
  const resolvedScriptureDirection = useResolvedScriptureDirection(
    passage?.content,
    scriptureDirection,
  );

  const providerTheme = useTheme();
  const theme = background || providerTheme;

  const activeAudio = passage && !passageLoading && !passageError ? audio : false;
  const versionPicker = showVersionPicker ? (
    <ReuseShadowBoundary>
      <BibleCardVersionPicker
        versionId={versionNum}
        onVersionChange={setVersionNum}
        theme={theme}
        onVersionPickerPress={onVersionPickerPress}
      />
    </ReuseShadowBoundary>
  ) : null;

  const isRefetching = passageLoading && passage !== null;
  const showSpinner = useDelayedLoading(isRefetching);
  const sectionStyle: BibleCardSectionStyle = {
    maxWidth: maxWidth === '100%' ? '100%' : `${maxWidth}px`,
    marginInline: 'auto',
    '--yv-reader-max-width': 'none',
  };

  return (
    <section
      data-yv-sdk
      data-yv-theme={theme}
      dir={interfaceDirection}
      className="yv:w-full yv:flex yv:flex-col yv:grow yv:bg-card yv:p-6 yv:rounded-2xl yv:box-border"
      style={sectionStyle}
    >
      {/* Default/number: fill the shell. Keep shared card-content (600px) only for full-bleed. */}
      <div className={maxWidth === '100%' ? 'yv:card-content' : 'yv:w-full'}>
        {/*
          The reference keeps at least its longest word's width (up to the full
          row), so the version button wraps below it instead of splitting words.
          Only a word wider than the whole card breaks.
        */}
        <div className="yv:flex yv:flex-wrap yv:gap-2 yv:w-full yv:justify-between yv:items-center yv:mb-4">
          {/*
            The error branch stays separate rather than folding into the loading
            branch, which would spin forever on error.
          */}
          {passage && !passageError ? (
            <div className="yv:grow yv:basis-0 yv:max-w-full yv:flex yv:items-center yv:gap-1.5">
              <BibleCardHeaderReference
                passage={passage}
                version={version}
                direction={resolvedScriptureDirection}
              />
              {showSpinner ? (
                <LoaderIcon className="yv:size-3 yv:animate-spin yv:text-muted-foreground" />
              ) : null}
            </div>
          ) : passageError ? (
            <BibleCardHeaderError />
          ) : (
            // As tall as the reference heading that replaces it.
            <div className="yv:flex yv:h-4 yv:items-center">
              <LoaderIcon className="yv:size-3 yv:animate-spin yv:text-muted-foreground" />
            </div>
          )}

          {/*
            The picker stays available during an error. A 404 means the passage
            is not in the selected version, so switching versions is the fix.
          */}
          <div
            className={
              activeAudio
                ? 'yv:ms-auto yv:flex yv:items-center yv:gap-[8px] yv:empty:hidden'
                : 'yv:contents'
            }
          >
            {activeAudio && (
              <BibleCardAudio
                key={`${versionNum}:${reference}`}
                reference={{ passageId: reference, versionId: versionNum }}
                options={activeAudio === true ? {} : activeAudio}
                selection={audioBibleSelection}
              />
            )}
            {versionPicker}
          </div>
        </div>

        <AnimatedHeight>
          {passageLoading && !passage ? (
            <BibleTextPlaceholder
              fontFamily={UNTITLED_SERIF_FONT}
              fontSize={16}
              label={t('loadingPassageAriaLabel')}
            />
          ) : (
            <ReuseShadowBoundary>
              <BibleTextView
                theme={theme}
                fontSize={16}
                fontFamily={UNTITLED_SERIF_FONT}
                reference={reference}
                versionId={versionNum}
                showVerseNumbers={false}
                passageState={{
                  passage,
                  loading: passageLoading,
                  error: passageError,
                }}
                onFootnotePress={onFootnotePress}
                highlights={isHighlightsControlled ? (highlights ?? []) : undefined}
                scriptureDirection={scriptureDirection}
              />
            </ReuseShadowBoundary>
          )}
        </AnimatedHeight>

        <BibleCardFooter
          attribution={!passageError && version ? getPassageAttribution(version)?.text : null}
        />
      </div>
    </section>
  );
}

export function BibleCard(props: BibleCardProps): React.ReactNode {
  // Preserve the pre-isolation first-render seed even though the card body
  // mounts only after the shadow root attaches.
  const initialVersionDefault = useRef(
    props.versionId !== undefined && props.onVersionChange !== undefined
      ? (props.defaultVersionId ?? DEFAULT_LICENSE_FREE_BIBLE_VERSION)
      : (props.versionId ?? props.defaultVersionId ?? DEFAULT_LICENSE_FREE_BIBLE_VERSION),
  ).current;
  const isHighlightsControlled = useHighlightsControlledLatch(props.highlights, 'BibleCard');

  return (
    <ShadowIsolationBoundary theme={props.background} portalStrategy="local-top-layer">
      <BibleCardImplementation
        {...props}
        initialVersionDefault={initialVersionDefault}
        isHighlightsControlled={isHighlightsControlled}
      />
    </ShadowIsolationBoundary>
  );
}
