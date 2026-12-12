'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  useAudioBibleClip,
  type AudioBibleReference,
  type AudioBibleSelection,
  type ResolvedAudioBibleClip,
} from '@youversion/platform-react-hooks';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { createBibleCardPlayback } from '@/lib/bible-card-playback';
import { PauseIcon } from './icons/pause';
import { PlayIcon } from './icons/play';
import { Button } from './ui/button';

export type BibleCardAudioOptions = Readonly<{
  /** Button fill. Defaults to the version picker background. */
  backgroundColor?: string;
  /** Icon color. Defaults to white on a custom background and the theme foreground otherwise. */
  foregroundColor?: string;
  /** Played portion of the ring. Defaults to #F23B22. */
  progressColor?: string;
  /** Unplayed portion of the ring. Defaults to the light or dark theme track. */
  progressTrackColor?: string;
  /** Called when playback starts or resumes, after the media begins playing. */
  onStart?: () => void;
  /** Called when active playback pauses, completes, or loses ownership. */
  onStop?: () => void;
}>;

export function BibleCardAudio({
  reference,
  options,
  selection,
}: {
  reference: AudioBibleReference;
  options: BibleCardAudioOptions;
  selection?: AudioBibleSelection;
}): React.ReactNode {
  const [supportsHls] = useState(
    () =>
      typeof document !== 'undefined' &&
      !!document.createElement('audio').canPlayType('application/vnd.apple.mpegurl'),
  );
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const select = useMemo<AudioBibleSelection | undefined>(() => {
    if (!unavailable.length) return selection;
    return (passage, catalog) =>
      (selection?.(passage, catalog) ?? catalog).filter(({ id }) => !unavailable.includes(id));
  }, [selection, unavailable]);
  const { data: clip } = useAudioBibleClip(reference, {
    enabled: true,
    supportsHls,
    select,
  });
  if (!clip) return null;

  return (
    <AudioControl
      key={JSON.stringify([clip.recordingId, clip.url, clip.start, clip.end])}
      clip={clip}
      options={options}
      onUnavailable={() =>
        setUnavailable((ids) => (ids.includes(clip.recordingId) ? ids : [...ids, clip.recordingId]))
      }
    />
  );
}

function AudioControl({
  clip,
  options,
  onUnavailable,
}: {
  clip: ResolvedAudioBibleClip;
  options: BibleCardAudioOptions;
  onUnavailable: () => void;
}): React.ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const media = useRef<HTMLAudioElement>(null);
  const session = useRef<ReturnType<typeof createBibleCardPlayback>>(null);
  const callbacks = useRef({ options, onUnavailable });
  const [progress, setProgress] = useState<number | null>(null);
  const playing = progress !== null;
  const { url, start, end } = clip;

  useEffect(() => {
    callbacks.current = { options, onUnavailable };
  }, [options, onUnavailable]);

  useEffect(() => {
    if (!media.current) return;
    const playback = createBibleCardPlayback(
      media.current,
      { url, start, end },
      setProgress,
      (event) => {
        if (event === 'started' || event === 'resumed') callbacks.current.options.onStart?.();
        else if (event === 'unavailable') callbacks.current.onUnavailable();
        else callbacks.current.options.onStop?.();
      },
    );
    session.current = playback;
    return () => {
      session.current = null;
      playback.dispose();
    };
  }, [url, start, end]);

  const style: CSSProperties = {
    backgroundColor: options.backgroundColor,
    color:
      options.foregroundColor ??
      (options.backgroundColor ? 'var(--yv-bible-card-audio-custom-foreground)' : undefined),
  };

  return (
    <>
      <audio ref={media} preload="none" hidden />
      <Button
        type="button"
        variant="secondary"
        size="icon"
        className="yv:relative yv:rounded-full yv:motion-safe:active:scale-[0.97] yv:motion-reduce:transition-none"
        style={style}
        aria-label={playing ? t('audio.pause', 'Pause') : t('audio.play', 'Play')}
        onClick={() => session.current?.toggle()}
      >
        {playing ? (
          <PauseIcon className="yv:size-4" />
        ) : (
          <PlayIcon className="yv:size-[15.4176px]" />
        )}
        {playing && (
          <svg
            className="yv:absolute yv:inset-0 yv:size-full"
            viewBox="0 0 36 36"
            aria-hidden="true"
          >
            <circle
              cx="18"
              cy="18"
              r="17"
              fill="none"
              vectorEffect="non-scaling-stroke"
              strokeWidth="2"
              stroke={options.progressTrackColor ?? 'var(--yv-bible-card-audio-track)'}
            />
            <circle
              cx="18"
              cy="18"
              r="17"
              fill="none"
              vectorEffect="non-scaling-stroke"
              strokeWidth="2"
              stroke={options.progressColor ?? 'var(--yv-bible-card-audio-progress)'}
              pathLength="100"
              strokeDasharray={`${progress} 100`}
              transform="rotate(-90 18 18)"
            />
          </svg>
        )}
      </Button>
      {playing && (
        <progress
          className="yv:sr-only"
          aria-label={t('audio.progress', 'Playback progress')}
          max={100}
          value={progress}
        />
      )}
    </>
  );
}
