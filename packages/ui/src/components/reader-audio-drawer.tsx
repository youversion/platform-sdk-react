import {
  createContext,
  memo,
  useContext,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type SelectHTMLAttributes,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { AudioBibleRecording } from '@youversion/platform-react-hooks';
import i18n from '@/i18n';
import { useInterfaceDirection } from '@/lib/direction';
import { isElementFromOwnerDocument } from '@/lib/shadow-root-host';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from './ui/dialog';
import { useBibleReaderContext } from './bible-reader-context';
import { PlayIcon } from './icons/play';
import { PauseIcon } from './icons/pause';
import { ChevronForwardIcon } from './icons/chevron-forward';
import { TimerIcon } from './icons/timer';
import { ChevronDownIcon } from './icons/chevron-down';
import { NextChapterIcon } from './icons/next-chapter';
import { PreviousChapterIcon } from './icons/previous-chapter';
import { NextVerseIcon } from './icons/next-verse';
import { PreviousVerseIcon } from './icons/previous-verse';

type AudioDrawerProps = {
  onDismissDrawer?: () => void;
  clip?: AudioBibleRecording;
  availableRecordings: AudioBibleRecording[];
  onRecordingSelect: (selectedRecording: AudioBibleRecording) => void;
  chapterTitle: string;
  versionAbbreviation?: string;
  shouldPlay: boolean;
  onTogglePlayback: () => void;
  playbackRate: number;
  setPlaybackRate: (playbackRate: number) => void;
  seekToSeconds: (positionSeconds: number) => void;
  activeVerseNumbers?: number[];
  onPreviousVerse?: () => void;
  onNextVerse?: () => void;
  onPreviousChapter?: () => void;
  onNextChapter?: () => void;
  isWholeChapter: boolean;
  timerMinutes: number;
  setTimerMinutes: (minutes: number) => void;
};

function formatSleepTimerLabel(
  minutes: number,
  language: string,
  unitDisplay: 'long' | 'narrow' = 'long',
) {
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: minutes < 60 ? 'minute' : 'hour',
    unitDisplay,
  }).format(minutes < 60 ? minutes : minutes / 60);
}

function formatPlaybackTime(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function TransportButton({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  onClick?: () => void;
}) {
  const rtl = useInterfaceDirection() === 'rtl';
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={rtl ? 'yv:[&_svg]:-scale-x-100' : undefined}
      aria-label={label}
      disabled={!onClick}
      onClick={onClick}
    >
      {icon}
    </Button>
  );
}

// Only the scrubber and clocks need updates between verse changes.
export const PlaybackPositionContext = createContext(0);

type PlaybackMetrics = { duration: number; elapsed: number; playedPercent: number };

export function getPlaybackProgress(
  clip: AudioBibleRecording | undefined,
  position: number,
): PlaybackMetrics {
  const duration = clip ? clip.end - clip.start : 0;
  const elapsed = clip ? Math.max(0, Math.min(duration, position - clip.start)) : 0;
  const playedPercent = duration > 0 ? (elapsed / duration) * 100 : 0;
  return { duration, elapsed, playedPercent };
}

function PlaybackProgress({
  clip,
  activeVerseNumbers,
  seekToSeconds,
}: Pick<AudioDrawerProps, 'clip' | 'activeVerseNumbers' | 'seekToSeconds'>) {
  const { t } = useTranslation(undefined, { i18n });
  const rtl = useInterfaceDirection() === 'rtl';
  const position = useContext(PlaybackPositionContext);
  const { duration, elapsed, playedPercent } = getPlaybackProgress(clip, position);
  const elapsedLabel = formatPlaybackTime(elapsed);
  const trackStyle: CSSProperties & { '--yv-played': string } = {
    '--yv-played': `${playedPercent}%`,
  };
  return (
    <>
      <span>{elapsedLabel}</span>
      <div className="yv:relative yv:min-w-0 yv:flex-1">
        {activeVerseNumbers && (
          // The thumb center travels between positions half a thumb width from each end.
          <div className="yv:pointer-events-none yv:absolute yv:inset-x-2 yv:bottom-full yv:@container">
            <span
              className="yv:block yv:w-max yv:max-w-[calc(100%+6rem)] yv:truncate yv:rounded-full yv:bg-[var(--yv-lyrics-canvas)] yv:px-5 yv:py-1"
              style={{
                // Allow the pill to extend over the clocks while the pointer stays on the thumb.
                transform: `translateX(calc(${rtl ? -1 : 1} * clamp(-3rem, calc(${playedPercent}cqi - 50%), calc(100cqi + 3rem - 100%))))`,
              }}
            >
              {activeVerseNumbers.length === 1
                ? t('verseLabel', { verseNum: activeVerseNumbers[0] })
                : t('audio.versesIndicator', 'Verses {{verses}}', {
                    verses: activeVerseNumbers.join(', '),
                  })}
            </span>
            <span
              aria-hidden="true"
              className="yv:absolute yv:bottom-0 yv:size-1.5 yv:-ms-0.75 yv:translate-y-1/2 yv:rotate-45 yv:bg-[var(--yv-lyrics-canvas)]"
              style={{ insetInlineStart: trackStyle['--yv-played'] }}
            />
          </div>
        )}
        <input
          type="range"
          min={0}
          max={duration}
          disabled={!clip}
          step="any"
          value={elapsed}
          aria-label={t('audio.progress', 'Playback progress')}
          aria-valuetext={`${elapsedLabel} / ${formatPlaybackTime(duration)}`}
          style={trackStyle}
          className={cn(
            'yv:block yv:h-9 yv:w-full yv:cursor-pointer yv:appearance-none yv:bg-transparent yv:text-foreground yv:forced-colors:appearance-auto',
            'yv:peer yv:focus-visible:outline-hidden',
            'yv:[--yv-played:0%]',
            rtl
              ? 'yv:[--yv-track:linear-gradient(to_left,currentColor_var(--yv-played),transparent_var(--yv-played))]'
              : 'yv:[--yv-track:linear-gradient(to_right,currentColor_var(--yv-played),transparent_var(--yv-played))]',
            'yv:[&::-webkit-slider-runnable-track]:h-1 yv:[&::-webkit-slider-runnable-track]:rounded-full yv:[&::-webkit-slider-runnable-track]:bg-foreground/20 yv:[&::-webkit-slider-runnable-track]:bg-[image:var(--yv-track)]',
            'yv:[&::-webkit-slider-thumb]:-mt-1.5 yv:[&::-webkit-slider-thumb]:size-4 yv:[&::-webkit-slider-thumb]:appearance-none yv:[&::-webkit-slider-thumb]:rounded-full yv:[&::-webkit-slider-thumb]:bg-foreground yv:[&::-webkit-slider-thumb]:shadow-sm',
            'yv:[&::-moz-range-track]:h-1 yv:[&::-moz-range-track]:rounded-full yv:[&::-moz-range-track]:bg-foreground/20 yv:[&::-moz-range-track]:bg-[image:var(--yv-track)]',
            'yv:[&::-moz-range-thumb]:size-4 yv:[&::-moz-range-thumb]:rounded-full yv:[&::-moz-range-thumb]:border-0 yv:[&::-moz-range-thumb]:bg-foreground yv:[&::-moz-range-thumb]:shadow-sm',
          )}
          onChange={(event) => {
            if (clip) seekToSeconds(clip.start + event.target.valueAsNumber);
          }}
        />
        <span
          aria-hidden="true"
          className="yv:pointer-events-none yv:absolute yv:inset-y-1.5 yv:-inset-x-0.5 yv:rounded-full yv:peer-focus-visible:ring-ring/50 yv:peer-focus-visible:ring-[3px]"
        />
      </div>
      <span>-{formatPlaybackTime(duration - elapsed)}</span>
    </>
  );
}

// Native selects can match :focus-visible even when opened with a pointer.
const playbackSelectProps = {
  className: 'yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer',
  onPointerDown: (event) => event.currentTarget.setAttribute('data-pointer-focus', ''),
  onKeyDown: (event) => event.currentTarget.removeAttribute('data-pointer-focus'),
  onBlur: (event) => event.currentTarget.removeAttribute('data-pointer-focus'),
} satisfies SelectHTMLAttributes<HTMLSelectElement>;

const playbackSelectorClasses =
  'yv:relative yv:grid yv:place-items-center yv:h-9 yv:min-w-9 yv:text-xs yv:rounded-full yv:has-[:focus-visible:not([data-pointer-focus])]:ring-ring/50 yv:has-[:focus-visible:not([data-pointer-focus])]:ring-[3px] yv:forced-colors:has-[:focus-visible:not([data-pointer-focus])]:outline-2';

export const AudioDrawer = memo(function AudioDrawer({
  clip,
  availableRecordings,
  onRecordingSelect,
  chapterTitle,
  versionAbbreviation,
  shouldPlay,
  onTogglePlayback,
  playbackRate,
  setPlaybackRate,
  seekToSeconds,
  activeVerseNumbers,
  onPreviousVerse,
  onNextVerse,
  onPreviousChapter,
  onNextChapter,
  isWholeChapter,
  timerMinutes,
  onDismissDrawer,
  setTimerMinutes,
}: AudioDrawerProps): ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const Title = onDismissDrawer ? 'h2' : DialogTitle;
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const toggleControlsRef = useRef<HTMLButtonElement>(null);
  const attributionButtonRef = useRef<HTMLButtonElement>(null);
  const closeAttributionButtonRef = useRef<HTMLButtonElement>(null);
  const [isAttributionOpen, setIsAttributionOpen] = useState(false);
  const { background, drawerHost } = useBibleReaderContext();
  // Events from the portaled attribution dialog also bubble through the drawer.
  function isSwipeTarget(drawer: HTMLElement, target: EventTarget): target is Element {
    return (
      isElementFromOwnerDocument(target, drawer, 'Element') &&
      drawer.contains(target) &&
      !target.closest('input,select')
    );
  }
  function finishSwipe(id: number, x: number, y: number) {
    const start = swipe.current;
    if (!start || id !== start.id) return;
    swipe.current = null;
    const distance = y - start.y;
    if (distance > 48 && distance > Math.abs(x - start.x)) onDismissDrawer?.();
  }
  const recording = clip?.recording;
  // A failed clip can disappear before its replacement loads. Keep the last
  // attribution visible through that gap and the dialog's exit animation.
  const [attribution, setAttribution] = useState<typeof recording>();
  if (isAttributionOpen && recording && recording !== attribution) setAttribution(recording);
  const narratorTitleRef = useRef<HTMLSpanElement>(null);
  const [truncatedTitle, setTruncatedTitle] = useState<string>();
  const canSwitchNarrator = availableRecordings.length > 1;
  const language = i18n.language;
  const speedFormat = useMemo(() => new Intl.NumberFormat(language), [language]);
  const sleepTimerLabel = timerMinutes
    ? formatSleepTimerLabel(timerMinutes, language, 'narrow')
    : null;
  const playPauseButton = (
    <Button
      type="button"
      size="icon"
      variant={controlsCollapsed ? 'ghost' : 'default'}
      className={cn(
        'yv:rounded-full',
        controlsCollapsed
          ? 'yv:text-[var(--yv-bible-card-audio-progress)]'
          : 'yv:size-[59px] yv:short:size-11 yv:bg-foreground yv:text-background yv:shadow-sm',
      )}
      aria-label={shouldPlay ? t('audio.pause', 'Pause') : t('audio.play', 'Play')}
      disabled={!clip}
      onClick={onTogglePlayback}
    >
      {!shouldPlay ? (
        <PlayIcon />
      ) : controlsCollapsed ? (
        <span aria-hidden className="yv:flex yv:items-end yv:gap-0.5">
          {[12, 16, 9].map((height) => (
            <span
              key={height}
              className="yv:w-1 yv:bg-current yv:rounded-full"
              style={{ height }}
            />
          ))}
        </span>
      ) : (
        <PauseIcon />
      )}
    </Button>
  );
  return (
    <div
      // Native vertical scrolling can cancel pointer events in a short drawer.
      // Touch events still report the end, so allow scrolling back to the top first.
      onTouchStart={(event) => {
        const touch = event.touches[0];
        swipe.current =
          onDismissDrawer &&
          touch &&
          event.touches.length === 1 &&
          !drawerHost?.scrollTop &&
          isSwipeTarget(event.currentTarget, event.target)
            ? { id: touch.identifier, x: touch.clientX, y: touch.clientY }
            : null;
      }}
      onTouchCancel={() => {
        swipe.current = null;
      }}
      onTouchEnd={(event) => {
        const touch = event.changedTouches[0];
        if (touch) finishSwipe(touch.identifier, touch.clientX, touch.clientY);
      }}
      onPointerDown={(event) => {
        if (
          !onDismissDrawer ||
          event.pointerType === 'touch' ||
          event.button !== 0 ||
          !event.isPrimary ||
          !isSwipeTarget(event.currentTarget, event.target)
        )
          return;
        swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.target.setPointerCapture?.(event.pointerId);
      }}
      onPointerCancel={(event) => {
        if (event.pointerType !== 'touch') swipe.current = null;
      }}
      onPointerUp={(event) => {
        if (event.pointerType !== 'touch')
          finishSwipe(event.pointerId, event.clientX, event.clientY);
      }}
      className={cn(
        !onDismissDrawer && 'yv:mx-3 yv:shadow-sm',
        'yv:rounded-t-3xl yv:bg-background yv:px-5 yv:pt-3.5 yv:pb-[max(1.5rem,env(safe-area-inset-bottom))] yv:text-center yv:overflow-auto yv:overscroll-contain yv:shrink-0 yv:max-h-[75%] yv:short:pt-1 yv:short:pb-[max(0.5rem,env(safe-area-inset-bottom))]',
      )}
    >
      <div className="yv:grid yv:grid-cols-[auto_minmax(0,1fr)_2.25rem] yv:items-start">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          ref={toggleControlsRef}
          aria-expanded={!controlsCollapsed}
          aria-label={
            controlsCollapsed
              ? t('audio.expandControls', 'Expand audio controls')
              : t('audio.collapseControls', 'Collapse audio controls')
          }
          onClick={onDismissDrawer ?? (() => setControlsCollapsed(!controlsCollapsed))}
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={cn('yv:opacity-30', controlsCollapsed && 'yv:rotate-180')}
          />
        </Button>
        <div className="yv:pt-2 yv:short:pt-0">
          <Title className="yv:text-[13px] yv:font-bold yv:truncate">
            <bdi dir="auto">{chapterTitle}</bdi>
          </Title>
          <p className="yv:text-[11px] yv:font-bold yv:text-muted-foreground yv:mt-1">
            <bdi dir="auto">{versionAbbreviation}</bdi>
          </p>
        </div>
        {controlsCollapsed && playPauseButton}
      </div>
      {!controlsCollapsed && (
        <>
          <div className="yv:mx-auto yv:mt-6 yv:short:mt-1 yv:flex yv:max-w-[17.25rem] yv:gap-1 yv:items-center yv:justify-between">
            {isWholeChapter && (
              <TransportButton
                label={t('previousChapterAriaLabel')}
                icon={<PreviousChapterIcon />}
                onClick={onPreviousChapter}
              />
            )}
            {(activeVerseNumbers || !clip) && (
              <TransportButton
                // Verse navigation and playback speed labels: https://github.com/youversion/platform-localization/pull/137
                label={t('audio.previousVerse', 'Previous verse')}
                icon={<PreviousVerseIcon className="yv:size-[26px]" />}
                onClick={onPreviousVerse}
              />
            )}
            <div className="yv:mx-auto">{playPauseButton}</div>
            {(activeVerseNumbers || !clip) && (
              <TransportButton
                label={t('audio.nextVerse', 'Next verse')}
                icon={<NextVerseIcon className="yv:size-[26px]" />}
                onClick={onNextVerse}
              />
            )}
            {isWholeChapter && (
              <TransportButton
                label={t('nextChapterAriaLabel')}
                icon={<NextChapterIcon />}
                onClick={onNextChapter}
              />
            )}
          </div>
          <div className="yv:mt-2 yv:pt-5 yv:text-[11px] yv:font-medium yv:tabular-nums">
            <div className="yv:flex yv:items-center yv:gap-2">
              <label className={cn(playbackSelectorClasses, 'yv:font-bold')}>
                <span>{speedFormat.format(playbackRate)}×</span>
                <select
                  aria-label={t('audio.playbackSpeed', 'Playback speed')}
                  {...playbackSelectProps}
                  value={playbackRate}
                  onChange={(event) => setPlaybackRate(Number(event.target.value))}
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>
                      {speedFormat.format(rate)}×
                    </option>
                  ))}
                </select>
              </label>
              <PlaybackProgress
                activeVerseNumbers={activeVerseNumbers}
                clip={clip}
                seekToSeconds={seekToSeconds}
              />
              {isWholeChapter && (
                <label className={playbackSelectorClasses}>
                  {sleepTimerLabel ? <span>{sleepTimerLabel}</span> : <TimerIcon />}
                  <select
                    aria-label={t('audio.sleepTimer')}
                    {...playbackSelectProps}
                    value={timerMinutes}
                    onChange={(event) => setTimerMinutes(Number(event.target.value))}
                  >
                    <option value={0}>{t('audio.sleepTimerOff')}</option>
                    {[5, 10, 15, 30, 60, 120].map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {formatSleepTimerLabel(minutes, language)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
          <div className="yv:mt-3.5 yv:mb-4 yv:short:my-1">
            <span
              className="yv:relative yv:inline-flex yv:max-w-full yv:cursor-default yv:gap-2 yv:items-center yv:border yv:border-border yv:rounded-full yv:px-3 yv:py-1 yv:text-[11px] yv:font-medium yv:focus-within:ring-2"
              title={truncatedTitle === recording?.title ? truncatedTitle : undefined}
              onPointerEnter={() => {
                const title = narratorTitleRef.current;
                setTruncatedTitle(
                  title && title.scrollWidth > title.clientWidth ? recording?.title : undefined,
                );
              }}
              onPointerLeave={() => setTruncatedTitle(undefined)}
            >
              <span ref={narratorTitleRef} className="yv:max-w-[12rem] yv:truncate">
                <bdi dir="auto">{recording?.title ?? t('audio.switchNarrator')}</bdi>
              </span>
              {canSwitchNarrator && (
                <>
                  <ChevronDownIcon aria-hidden="true" className="yv:size-4 yv:shrink-0" />
                  <select
                    aria-label={t('audio.switchNarrator')}
                    value={clip?.recordingKey ?? ''}
                    className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                    onChange={(event) => {
                      const selectedRecording = availableRecordings.find(
                        (item) => item.recordingKey === event.target.value,
                      );
                      if (selectedRecording) onRecordingSelect(selectedRecording);
                    }}
                  >
                    {availableRecordings.map(({ recording: recordingMetadata, recordingKey }) => (
                      <option dir="auto" key={recordingKey} value={recordingKey}>
                        {recordingMetadata.dramatized
                          ? t('audio.dramatizedNarrator', '{{narrator}} (Dramatized)', {
                              narrator: recordingMetadata.title,
                            })
                          : recordingMetadata.title}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </span>
          </div>
        </>
      )}
      {recording && (
        <button
          ref={attributionButtonRef}
          type="button"
          className="yv:inline-flex yv:max-w-full yv:items-center yv:text-[13px] yv:font-medium yv:text-muted-foreground yv:cursor-pointer"
          onClick={() => setIsAttributionOpen(true)}
        >
          <span className="yv:truncate yv:max-w-[11rem]">
            <bdi dir="auto">{recording.copyright || recording.title}</bdi>
          </span>
          <ChevronForwardIcon className="yv:size-4" />
        </button>
      )}
      <Dialog open={isAttributionOpen} onOpenChange={setIsAttributionOpen}>
        <DialogContent
          scrollable
          theme={background}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeAttributionButtonRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = attributionButtonRef.current ?? toggleControlsRef.current;
            target?.focus({ preventScroll: true });
          }}
          className="yv:max-h-[80dvh] yv:overflow-auto yv:overscroll-contain yv:wrap-anywhere"
        >
          <DialogTitle className="yv:font-bold">
            <bdi dir="auto">{attribution?.title}</bdi>
          </DialogTitle>
          <DialogDescription className="yv:whitespace-pre-line yv:my-4">
            <bdi dir="auto">{attribution?.copyright}</bdi>
          </DialogDescription>
          <div className="yv:flex yv:justify-end">
            <Button
              ref={closeAttributionButtonRef}
              type="button"
              onClick={() => setIsAttributionOpen(false)}
            >
              {t('close')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
});
