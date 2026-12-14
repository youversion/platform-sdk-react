import { createContext, memo, useContext, useRef, useState, type ReactNode } from 'react';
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

type DrawerProps = {
  clip?: AudioBibleRecording;
  choices: AudioBibleRecording[];
  select: (choice: AudioBibleRecording) => void;
  title: string;
  version?: string;
  playing: boolean;
  toggle: () => void;
  speed: number;
  setSpeed: (speed: number) => void;
  seek: (position: number) => void;
  verses?: number[];
  previousVerse?: () => void;
  nextVerse?: () => void;
  previousChapter?: () => void;
  nextChapter?: () => void;
  wholeChapter: boolean;
  timerMinutes: number;
  setTimerMinutes: (minutes: number) => void;
};

function timerLabel(minutes: number, language: string, unitDisplay: 'long' | 'narrow' = 'long') {
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: minutes < 60 ? 'minute' : 'hour',
    unitDisplay,
  }).format(minutes < 60 ? minutes : minutes / 60);
}

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function TransportButton({
  label,
  icon,
  action,
}: {
  label: string;
  icon: ReactNode;
  action?: () => void;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label={label}
      disabled={!action}
      onClick={action}
    >
      {icon}
    </Button>
  );
}

// Only the scrubber and clocks need updates between verse changes.
export const PlaybackPositionContext = createContext(0);

function PlaybackProgress({ clip, seek }: Pick<DrawerProps, 'clip' | 'seek'>) {
  const { t } = useTranslation(undefined, { i18n });
  const position = useContext(PlaybackPositionContext);
  const duration = clip ? clip.end - clip.start : 0;
  const elapsed = clip ? Math.max(0, Math.min(duration, position - clip.start)) : 0;
  return (
    <>
      <span>{clock(elapsed)}</span>
      <input
        type="range"
        min={0}
        max={duration}
        disabled={!clip}
        step="any"
        value={elapsed}
        aria-label={t('audio.progress', 'Playback progress')}
        className="yv:min-w-0 yv:flex-1 yv:accent-foreground yv:cursor-pointer"
        onChange={(event) => {
          if (clip) seek(clip.start + event.target.valueAsNumber);
        }}
      />
      <span>-{clock(duration - elapsed)}</span>
    </>
  );
}

export const AudioDrawer = memo(function AudioDrawer({
  clip,
  choices,
  select,
  title,
  version,
  playing,
  toggle,
  speed,
  setSpeed,
  seek,
  verses,
  previousVerse,
  nextVerse,
  previousChapter,
  nextChapter,
  wholeChapter,
  timerMinutes,
  setTimerMinutes,
}: DrawerProps): ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const [compact, setCompact] = useState(false);
  const attribution = useRef<HTMLButtonElement>(null);
  const closeDetails = useRef<HTMLButtonElement>(null);
  const [showDetails, setShowDetails] = useState(false);
  const { background } = useBibleReaderContext();
  const recording = clip?.recording;
  const activeTimer = timerMinutes ? timerLabel(timerMinutes, i18n.language, 'narrow') : null;
  const play = (
    <Button
      type="button"
      size="icon"
      variant={compact ? 'ghost' : 'default'}
      className={cn(
        'yv:rounded-full',
        compact
          ? 'yv:text-[var(--yv-bible-card-audio-progress)]'
          : 'yv:size-[59px] yv:short:size-11 yv:bg-foreground yv:text-background yv:shadow-sm',
      )}
      aria-label={playing ? t('audio.pause', 'Pause') : t('audio.play', 'Play')}
      disabled={!clip}
      onClick={toggle}
    >
      {!playing ? (
        <PlayIcon />
      ) : compact ? (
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
          aria-expanded={!compact}
          aria-label={
            compact
              ? t('audio.expandControls', 'Expand audio controls')
              : t('audio.collapseControls', 'Collapse audio controls')
          }
          onClick={() => setCompact(!compact)}
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={cn('yv:opacity-30', compact && 'yv:rotate-180')}
          />
        </Button>
        <div className="yv:pt-2 yv:short:pt-0">
          <DialogTitle className="yv:text-[13px] yv:font-bold yv:truncate">{title}</DialogTitle>
          <p className="yv:text-[11px] yv:font-bold yv:text-muted-foreground yv:mt-1">{version}</p>
        </div>
        {compact && play}
      </div>
      {!compact && (
        <>
          <div
            dir="ltr"
            className="yv:mx-auto yv:mt-6 yv:short:mt-1 yv:flex yv:max-w-[17.25rem] yv:gap-1 yv:items-center yv:justify-between"
          >
            {wholeChapter && (
              <TransportButton
                label={t('previousChapterAriaLabel')}
                icon={<PreviousChapterIcon />}
                action={previousChapter}
              />
            )}
            {(verses || !clip) && (
              <TransportButton
                label={t('audio.previousVerse', 'Previous verse')}
                icon={<PreviousVerseIcon className="yv:size-[26px]" />}
                action={previousVerse}
              />
            )}
            <div className="yv:mx-auto">{play}</div>
            {(verses || !clip) && (
              <TransportButton
                label={t('audio.nextVerse', 'Next verse')}
                icon={<NextVerseIcon className="yv:size-[26px]" />}
                action={nextVerse}
              />
            )}
            {wholeChapter && (
              <TransportButton
                label={t('nextChapterAriaLabel')}
                icon={<NextChapterIcon />}
                action={nextChapter}
              />
            )}
          </div>
          <div className="yv:mt-2 yv:text-[11px] yv:font-medium yv:tabular-nums" dir="ltr">
            <div className="yv:h-5">
              {verses && (
                <span className="yv:rounded-full yv:bg-[var(--yv-lyrics-canvas)] yv:px-5 yv:py-1">
                  {verses.length === 1
                    ? t('verseLabel', { verseNum: verses[0] })
                    : t('audio.versesIndicator', 'Verses {{verses}}', {
                        verses: verses.join(', '),
                      })}
                </span>
              )}
            </div>
            <div className="yv:flex yv:items-center yv:gap-2">
              <label className="yv:relative yv:font-bold yv:text-xs yv:size-9 yv:grid yv:place-items-center yv:focus-within:ring-2">
                {speed}×
                <select
                  aria-label={t('audio.playbackSpeed', 'Playback speed')}
                  className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                  value={speed}
                  onChange={(event) => setSpeed(Number(event.target.value))}
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}×
                    </option>
                  ))}
                </select>
              </label>
              <PlaybackProgress clip={clip} seek={seek} />
              {wholeChapter && (
                <label className="yv:relative yv:h-9 yv:min-w-9 yv:text-xs yv:grid yv:place-items-center yv:focus-within:ring-2">
                  {activeTimer ? <span>{activeTimer}</span> : <TimerIcon />}
                  <select
                    aria-label={t('audio.sleepTimer')}
                    className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                    value={timerMinutes}
                    onChange={(event) => setTimerMinutes(Number(event.target.value))}
                  >
                    <option value={0}>{t('audio.sleepTimerOff')}</option>
                    {[5, 10, 15, 30, 60, 120].map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {timerLabel(minutes, i18n.language)}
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
              {choices.length > 1 && <ChevronDownIcon aria-hidden="true" className="yv:size-4" />}
              <select
                aria-label={t('audio.switchNarrator')}
                value={recording?.id ?? ''}
                disabled={choices.length < 2}
                className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                onChange={(event) => {
                  const choice = choices.find((item) => item.recording.id === event.target.value);
                  if (choice) select(choice);
                }}
              >
                {choices.map(({ recording: row }) => (
                  <option key={row.id} value={row.id}>
                    {row.dramatized
                      ? t('audio.dramatizedNarrator', '{{narrator}} (Dramatized)', {
                          narrator: row.title,
                        })
                      : row.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}
      {recording && (
        <button
          ref={attribution}
          type="button"
          className="yv:inline-flex yv:max-w-full yv:items-center yv:text-[13px] yv:font-medium yv:text-muted-foreground yv:cursor-pointer"
          onClick={() => setShowDetails(true)}
        >
          <span className="yv:truncate yv:max-w-[11rem]">
            {recording.copyright || recording.title}
          </span>
          <ChevronForwardIcon className="yv:size-4" />
        </button>
      )}
      <Dialog open={showDetails} onOpenChange={setShowDetails}>
        <DialogContent
          theme={background}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeDetails.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            attribution.current?.focus({ preventScroll: true });
          }}
          className="yv:max-h-[80dvh] yv:overflow-auto yv:overscroll-contain yv:wrap-anywhere"
        >
          <DialogTitle className="yv:font-bold">
            {recording?.title ?? t('loadingPassageAriaLabel')}
          </DialogTitle>
          <DialogDescription className="yv:whitespace-pre-line yv:my-4">
            {recording?.copyright}
          </DialogDescription>
          <Button ref={closeDetails} type="button" onClick={() => setShowDetails(false)}>
            {t('close')}
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
});
