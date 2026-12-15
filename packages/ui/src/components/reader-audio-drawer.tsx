import {
  createContext,
  memo,
  useContext,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { AudioBibleRecording } from '@youversion/platform-react-hooks';
import i18n from '@/i18n';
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
  clip?: AudioBibleRecording;
  availableRecordings: AudioBibleRecording[];
  onRecordingSelect: (selectedRecording: AudioBibleRecording) => void;
  chapterTitle: string;
  versionAbbreviation?: string;
  playing: boolean;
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
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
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

function PlaybackProgress({
  clip,
  seekToSeconds,
}: Pick<AudioDrawerProps, 'clip' | 'seekToSeconds'>) {
  const { t } = useTranslation(undefined, { i18n });
  const position = useContext(PlaybackPositionContext);
  const duration = clip ? clip.end - clip.start : 0;
  const elapsed = clip ? Math.max(0, Math.min(duration, position - clip.start)) : 0;
  const trackStyle: CSSProperties & { '--yv-played': string } = {
    '--yv-played': `${duration > 0 ? (elapsed / duration) * 100 : 0}%`,
  };
  return (
    <>
      <span>{formatPlaybackTime(elapsed)}</span>
      <input
        type="range"
        min={0}
        max={duration}
        disabled={!clip}
        step="any"
        value={elapsed}
        aria-label={t('audio.progress', 'Playback progress')}
        style={trackStyle}
        className={cn(
          'yv:h-9 yv:min-w-0 yv:flex-1 yv:cursor-pointer yv:appearance-none yv:bg-transparent yv:text-foreground yv:forced-colors:appearance-auto',
          'yv:focus-visible:outline-2 yv:focus-visible:outline-offset-2 yv:focus-visible:outline-foreground',
          'yv:[--yv-played:0%] yv:[--yv-track:linear-gradient(to_right,currentColor_var(--yv-played),transparent_var(--yv-played))]',
          'yv:[&::-webkit-slider-runnable-track]:h-1 yv:[&::-webkit-slider-runnable-track]:rounded-full yv:[&::-webkit-slider-runnable-track]:bg-foreground/20 yv:[&::-webkit-slider-runnable-track]:bg-[image:var(--yv-track)]',
          'yv:[&::-webkit-slider-thumb]:-mt-1.5 yv:[&::-webkit-slider-thumb]:size-4 yv:[&::-webkit-slider-thumb]:appearance-none yv:[&::-webkit-slider-thumb]:rounded-full yv:[&::-webkit-slider-thumb]:bg-foreground yv:[&::-webkit-slider-thumb]:shadow-sm',
          'yv:[&::-moz-range-track]:h-1 yv:[&::-moz-range-track]:rounded-full yv:[&::-moz-range-track]:bg-foreground/20 yv:[&::-moz-range-track]:bg-[image:var(--yv-track)]',
          'yv:[&::-moz-range-thumb]:size-4 yv:[&::-moz-range-thumb]:rounded-full yv:[&::-moz-range-thumb]:border-0 yv:[&::-moz-range-thumb]:bg-foreground yv:[&::-moz-range-thumb]:shadow-sm',
        )}
        onChange={(event) => {
          if (clip) seekToSeconds(clip.start + event.target.valueAsNumber);
        }}
      />
      <span>-{formatPlaybackTime(duration - elapsed)}</span>
    </>
  );
}

export const AudioDrawer = memo(function AudioDrawer({
  clip,
  availableRecordings,
  onRecordingSelect,
  chapterTitle,
  versionAbbreviation,
  playing,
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
  setTimerMinutes,
}: AudioDrawerProps): ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const [isCollapsed, setIsCollapsed] = useState(false);
  const attributionButtonRef = useRef<HTMLButtonElement>(null);
  const closeAttributionButtonRef = useRef<HTMLButtonElement>(null);
  const [isAttributionOpen, setIsAttributionOpen] = useState(false);
  const { background } = useBibleReaderContext();
  const recording = clip?.recording;
  const sleepTimerLabel = timerMinutes
    ? formatSleepTimerLabel(timerMinutes, i18n.language, 'narrow')
    : null;
  const playPauseButton = (
    <Button
      type="button"
      size="icon"
      variant={isCollapsed ? 'ghost' : 'default'}
      className={cn(
        'yv:rounded-full',
        isCollapsed
          ? 'yv:text-[var(--yv-bible-card-audio-progress)]'
          : 'yv:size-[59px] yv:short:size-11 yv:bg-foreground yv:text-background yv:shadow-sm',
      )}
      aria-label={playing ? t('audio.pause', 'Pause') : t('audio.play', 'Play')}
      disabled={!clip}
      onClick={onTogglePlayback}
    >
      {!playing ? (
        <PlayIcon />
      ) : isCollapsed ? (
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
    <div className="yv:mx-3 yv:rounded-t-3xl yv:bg-background yv:px-5 yv:pt-3.5 yv:pb-[max(1.5rem,env(safe-area-inset-bottom))] yv:shadow-sm yv:text-center yv:overflow-auto yv:overscroll-contain yv:shrink-0 yv:max-h-[75%] yv:short:pt-1 yv:short:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <div className="yv:grid yv:grid-cols-[auto_minmax(0,1fr)_2.25rem] yv:items-start">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-expanded={!isCollapsed}
          aria-label={
            isCollapsed
              ? t('audio.expandControls', 'Expand audio controls')
              : t('audio.collapseControls', 'Collapse audio controls')
          }
          onClick={() => setIsCollapsed(!isCollapsed)}
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={cn('yv:opacity-30', isCollapsed && 'yv:rotate-180')}
          />
        </Button>
        <div className="yv:pt-2 yv:short:pt-0">
          <DialogTitle className="yv:text-[13px] yv:font-bold yv:truncate">
            {chapterTitle}
          </DialogTitle>
          <p className="yv:text-[11px] yv:font-bold yv:text-muted-foreground yv:mt-1">
            {versionAbbreviation}
          </p>
        </div>
        {isCollapsed && playPauseButton}
      </div>
      {!isCollapsed && (
        <>
          <div
            dir="ltr"
            className="yv:mx-auto yv:mt-6 yv:short:mt-1 yv:flex yv:max-w-[17.25rem] yv:gap-1 yv:items-center yv:justify-between"
          >
            {isWholeChapter && (
              <TransportButton
                label={t('previousChapterAriaLabel')}
                icon={<PreviousChapterIcon />}
                onClick={onPreviousChapter}
              />
            )}
            {(activeVerseNumbers || !clip) && (
              <TransportButton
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
          <div className="yv:mt-2 yv:text-[11px] yv:font-medium yv:tabular-nums" dir="ltr">
            <div className="yv:h-5">
              {activeVerseNumbers && (
                <span className="yv:rounded-full yv:bg-[var(--yv-lyrics-canvas)] yv:px-5 yv:py-1">
                  {activeVerseNumbers.length === 1
                    ? t('verseLabel', { verseNum: activeVerseNumbers[0] })
                    : t('audio.versesIndicator', 'Verses {{verses}}', {
                        verses: activeVerseNumbers.join(', '),
                      })}
                </span>
              )}
            </div>
            <div className="yv:flex yv:items-center yv:gap-2">
              <label className="yv:relative yv:font-bold yv:text-xs yv:size-9 yv:grid yv:place-items-center yv:focus-within:ring-2">
                {playbackRate}×
                <select
                  aria-label={t('audio.playbackSpeed', 'Playback speed')}
                  className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                  value={playbackRate}
                  onChange={(event) => setPlaybackRate(Number(event.target.value))}
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}×
                    </option>
                  ))}
                </select>
              </label>
              <PlaybackProgress clip={clip} seekToSeconds={seekToSeconds} />
              {isWholeChapter && (
                <label className="yv:relative yv:h-9 yv:min-w-9 yv:text-xs yv:grid yv:place-items-center yv:focus-within:ring-2">
                  {sleepTimerLabel ? <span>{sleepTimerLabel}</span> : <TimerIcon />}
                  <select
                    aria-label={t('audio.sleepTimer')}
                    className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                    value={timerMinutes}
                    onChange={(event) => setTimerMinutes(Number(event.target.value))}
                  >
                    <option value={0}>{t('audio.sleepTimerOff')}</option>
                    {[5, 10, 15, 30, 60, 120].map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {formatSleepTimerLabel(minutes, i18n.language)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
          <div className="yv:mt-3.5 yv:mb-4 yv:short:my-1">
            <label className="yv:relative yv:inline-flex yv:gap-2 yv:items-center yv:border yv:border-border yv:rounded-full yv:px-3 yv:py-1 yv:text-[11px] yv:font-medium yv:focus-within:ring-2">
              <span className="yv:max-w-[12rem] yv:truncate">
                {recording?.title ?? t('audio.switchNarrator')}
              </span>
              {availableRecordings.length > 1 && (
                <ChevronDownIcon aria-hidden="true" className="yv:size-4" />
              )}
              <select
                aria-label={t('audio.switchNarrator')}
                value={recording?.id ?? ''}
                disabled={availableRecordings.length < 2}
                className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                onChange={(event) => {
                  const selectedRecording = availableRecordings.find(
                    (item) => item.recording.id === event.target.value,
                  );
                  if (selectedRecording) onRecordingSelect(selectedRecording);
                }}
              >
                {availableRecordings.map(({ recording: recordingMetadata }) => (
                  <option key={recordingMetadata.id} value={recordingMetadata.id}>
                    {recordingMetadata.dramatized
                      ? t('audio.dramatizedNarrator', '{{narrator}} (Dramatized)', {
                          narrator: recordingMetadata.title,
                        })
                      : recordingMetadata.title}
                  </option>
                ))}
              </select>
            </label>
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
            {recording.copyright || recording.title}
          </span>
          <ChevronForwardIcon className="yv:size-4" />
        </button>
      )}
      <Dialog open={isAttributionOpen} onOpenChange={setIsAttributionOpen}>
        <DialogContent
          theme={background}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeAttributionButtonRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            attributionButtonRef.current?.focus({ preventScroll: true });
          }}
          className="yv:max-h-[80dvh] yv:overflow-auto yv:overscroll-contain yv:wrap-anywhere"
        >
          <DialogTitle className="yv:font-bold">
            {recording?.title ?? t('loadingPassageAriaLabel')}
          </DialogTitle>
          <DialogDescription className="yv:whitespace-pre-line yv:my-4">
            {recording?.copyright}
          </DialogDescription>
          <Button
            ref={closeAttributionButtonRef}
            type="button"
            onClick={() => setIsAttributionOpen(false)}
          >
            {t('close')}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
});
