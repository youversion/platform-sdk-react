import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
import timerIcon from './icons/audio/timer.svg';
import chevron from './icons/audio/chevron.svg';
import nextChapter from './icons/audio/next-chapter.svg';
import previousChapter from './icons/audio/previous-chapter.svg';
import nextVerse from './icons/audio/next-verse.svg';
import previousVerse from './icons/audio/previous-verse.svg';

type DrawerProps = {
  clip?: AudioBibleRecording;
  choices: AudioBibleRecording[];
  select: (choice: AudioBibleRecording) => void;
  title: ReactNode;
  version?: string;
  playing: boolean;
  toggle: () => void;
  speed: number;
  setSpeed: (speed: number) => void;
  position: number;
  seek: (position: number) => void;
  verses?: number[];
  previousVerse?: number;
  nextVerse?: number;
  previousChapter?: () => void;
  nextChapter?: () => void;
  wholeChapter: boolean;
  pause: () => void;
};

function timerLabel(minutes: number, language: string) {
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: minutes < 60 ? 'minute' : 'hour',
    unitDisplay: 'long',
  }).format(minutes < 60 ? minutes : minutes / 60);
}

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function TransportButton({
  label,
  icon,
  action,
  flip,
}: {
  label: string;
  icon: string;
  action?: () => void;
  flip?: boolean;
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
      <img src={icon} alt="" className={cn('yv:dark:invert', flip && 'yv:-scale-x-100')} />
    </Button>
  );
}

export function AudioDrawer(props: DrawerProps): ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const language = i18n.language;
  const timerOptions = useMemo(
    () =>
      [5, 10, 15, 30, 60, 120].map((minutes) => (
        <option key={minutes} value={minutes}>
          {timerLabel(minutes, language)}
        </option>
      )),
    [language],
  );
  const [compact, setCompact] = useState(false);
  const [timer, setTimer] = useState<{ minutes: number; deadline: number } | null>(null);
  const { pause } = props;
  useEffect(() => {
    if (!timer) return;
    const timeout = window.setTimeout(
      () => {
        setTimer(null);
        pause();
      },
      Math.max(0, timer.deadline - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [timer, pause]);
  const [details, setDetails] = useState(false);
  const { background } = useBibleReaderContext();
  const { clip, choices, playing, position, verses, wholeChapter } = props;
  const recording = clip?.recording;
  const elapsed = clip ? position - clip.start : 0;
  const duration = clip ? clip.end - clip.start : 0;
  const play = (
    <Button
      type="button"
      size="icon"
      variant={compact ? 'ghost' : 'default'}
      className={cn(
        'yv:rounded-full',
        compact
          ? 'yv:text-[var(--yv-bible-card-audio-progress)]'
          : 'yv:size-[59px] yv:bg-foreground yv:text-background yv:shadow-sm',
      )}
      aria-label={playing ? t('audio.pause', 'Pause') : t('audio.play', 'Play')}
      onClick={props.toggle}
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
  function step(ms?: number) {
    return ms === undefined ? undefined : () => props.seek(ms / 1000);
  }
  return (
    <div className="yv:mx-3 yv:rounded-t-3xl yv:bg-background yv:px-5 yv:pt-3.5 yv:pb-[max(1.5rem,env(safe-area-inset-bottom))] yv:shadow-sm yv:text-center yv:overflow-auto yv:shrink-0 yv:max-h-[75%]">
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
          <img
            alt=""
            src={chevron}
            className={cn('yv:opacity-30 yv:dark:invert', compact && 'yv:rotate-180')}
          />
        </Button>
        <div className="yv:pt-2">
          {props.title}
          <p className="yv:text-[11px] yv:font-bold yv:text-muted-foreground yv:mt-1">
            {props.version}
          </p>
        </div>
        {compact && play}
      </div>
      {!compact && (
        <>
          <div
            dir="ltr"
            className="yv:mx-auto yv:mt-6 yv:flex yv:max-w-[17.25rem] yv:gap-1 yv:items-center yv:justify-between"
          >
            {wholeChapter && (
              <TransportButton
                label={t('previousChapterAriaLabel')}
                icon={previousChapter}
                action={props.previousChapter}
              />
            )}
            {(verses || !clip) && (
              <TransportButton
                label={t('audio.previousVerse', 'Previous verse')}
                icon={previousVerse}
                action={step(props.previousVerse)}
              />
            )}
            <div className="yv:mx-auto">{play}</div>
            {(verses || !clip) && (
              <TransportButton
                label={t('audio.nextVerse', 'Next verse')}
                icon={nextVerse}
                action={step(props.nextVerse)}
              />
            )}
            {wholeChapter && (
              <TransportButton
                label={t('nextChapterAriaLabel')}
                icon={nextChapter}
                action={props.nextChapter}
                flip
              />
            )}
          </div>
          <div className="yv:mt-2 yv:text-[11px] yv:font-medium yv:tabular-nums" dir="ltr">
            <div className="yv:h-5">
              {verses && (
                <span className="yv:rounded-full yv:bg-[var(--yv-lyrics-canvas)] yv:px-5 yv:py-1">
                  {verses.length === 1
                    ? t('audio.verseIndicator', {
                        verse: verses[0],
                        defaultValue: 'Verse {{verse}}',
                      })
                    : t('audio.versesIndicator', {
                        verses: verses.join(', '),
                        defaultValue: 'Verses {{verses}}',
                      })}
                </span>
              )}
            </div>
            <div className="yv:flex yv:items-center yv:gap-2">
              <label className="yv:relative yv:font-bold yv:text-xs yv:size-9 yv:grid yv:place-items-center yv:focus-within:ring-2">
                {props.speed}×
                <select
                  aria-label={t('audio.playbackSpeed', 'Playback speed')}
                  className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                  value={props.speed}
                  onChange={(event) => props.setSpeed(Number(event.target.value))}
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}×
                    </option>
                  ))}
                </select>
              </label>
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
                  if (clip) props.seek(clip.start + event.target.valueAsNumber);
                }}
              />
              <span>-{clock(duration - elapsed)}</span>
              {wholeChapter && (
                <label className="yv:relative yv:size-9 yv:grid yv:place-items-center yv:focus-within:ring-2">
                  {timer ? (
                    <span>{timer.minutes}</span>
                  ) : (
                    <img src={timerIcon} alt="" className="yv:dark:invert" />
                  )}
                  <select
                    aria-label={t('audio.sleepTimer')}
                    className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                    value={timer?.minutes ?? 0}
                    onChange={(event) => {
                      const minutes = Number(event.target.value);
                      setTimer(
                        minutes ? { minutes, deadline: Date.now() + minutes * 60000 } : null,
                      );
                    }}
                  >
                    <option value={0}>{t('audio.sleepTimerOff')}</option>
                    {timerOptions}
                  </select>
                </label>
              )}
            </div>
          </div>
          <div className="yv:mt-3.5 yv:mb-4">
            <label className="yv:relative yv:inline-flex yv:gap-2 yv:items-center yv:border yv:border-border yv:rounded-full yv:px-3 yv:py-1 yv:text-[11px] yv:font-medium yv:focus-within:ring-2">
              <span className="yv:max-w-[12rem] yv:truncate">
                {choices.length === 1 ? recording?.title : t('audio.switchNarrator')}
              </span>
              {choices.length > 1 && <img className="yv:w-4 yv:dark:invert" src={chevron} alt="" />}
              <select
                aria-label={t('audio.switchNarrator')}
                value={recording?.id ?? ''}
                disabled={choices.length < 2}
                className="yv:absolute yv:inset-0 yv:w-full yv:opacity-0 yv:cursor-pointer"
                onChange={(event) => {
                  const choice = choices.find((item) => item.recording.id === event.target.value);
                  if (choice) props.select(choice);
                }}
              >
                {choices.map(({ recording: row }) => (
                  <option key={row.id} value={row.id}>
                    {row.dramatized
                      ? t('audio.dramatizedNarrator', {
                          narrator: row.title,
                          defaultValue: '{{narrator}} (Dramatized)',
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
        <>
          <button
            type="button"
            className="yv:inline-flex yv:max-w-full yv:items-center yv:text-[13px] yv:font-medium yv:text-muted-foreground yv:cursor-pointer"
            onClick={() => setDetails(true)}
          >
            <span className="yv:truncate yv:max-w-[11rem]">
              {recording.copyright || recording.title}
            </span>
            <ChevronForwardIcon className="yv:size-4" />
          </button>
          <Dialog open={details} onOpenChange={setDetails}>
            <DialogContent
              theme={background}
              className="yv:max-h-[80dvh] yv:overflow-auto yv:wrap-anywhere yv:motion-reduce:animate-none!"
            >
              <DialogTitle className="yv:font-bold">{recording.title}</DialogTitle>
              <DialogDescription className="yv:whitespace-pre-line yv:my-4">
                {recording.copyright}
              </DialogDescription>
              <Button type="button" onClick={() => setDetails(false)}>
                {t('close')}
              </Button>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
