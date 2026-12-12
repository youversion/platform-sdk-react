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
  const [supportsHls, setSupportsHls] = useState(false);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const select = useMemo<AudioBibleSelection | undefined>(() => {
    if (!unavailable.length) return selection;
    return (passage, catalog) =>
      (selection?.(passage, catalog) ?? catalog).filter(({ id }) => !unavailable.includes(id));
  }, [selection, unavailable]);
  useEffect(() => {
    setSupportsHls(!!document.createElement('audio').canPlayType('application/vnd.apple.mpegurl'));
  }, []);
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
  const [state, update] = useState<{ playing: boolean; progress: number | null }>({
    playing: false,
    progress: null,
  });
  const { url, start, end } = clip;

  useEffect(() => {
    callbacks.current = { options, onUnavailable };
  }, [options, onUnavailable]);

  useEffect(() => {
    if (!media.current) return;
    const playback = createBibleCardPlayback(
      media.current,
      { url, start, end },
      update,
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
        aria-label={state.playing ? t('audio.pause', 'Pause') : t('audio.play', 'Play')}
        onClick={() => session.current?.toggle()}
      >
        {state.playing ? (
          <svg viewBox="0 0 16 16" aria-hidden="true" className="yv:size-4" fill="currentColor">
            <rect x="3.5" y="2.5" width="3" height="11" rx="1" />
            <rect x="9.5" y="2.5" width="3" height="11" rx="1" />
          </svg>
        ) : (
          <svg
            viewBox="0 0 15.4176 15.4176"
            aria-hidden="true"
            className="yv:size-[15.4176px]"
            fill="currentColor"
          >
            <path d="M12.0495 5.56689C13.4474 6.37399 14.1464 6.77754 14.2979 7.34299C14.3621 7.58262 14.3621 7.83493 14.2979 8.07456C14.1464 8.64001 13.4474 9.04356 12.0495 9.85066L6.91252 12.8165C5.51459 13.6236 4.81562 14.0271 4.25017 13.8756C4.01054 13.8114 3.79204 13.6852 3.61662 13.5098C3.20268 13.0959 3.20268 12.2888 3.20268 10.6746L3.20268 4.74296C3.20268 3.12876 3.20268 2.32166 3.61662 1.90773C3.79204 1.73231 4.01054 1.60615 4.25017 1.54194C4.81562 1.39043 5.51459 1.79398 6.91253 2.60108L12.0495 5.56689Z" />
          </svg>
        )}
        {state.progress !== null && (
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
              strokeDasharray={`${state.progress * 100} 100`}
              transform="rotate(-90 18 18)"
            />
          </svg>
        )}
      </Button>
      {state.progress !== null && (
        <progress
          className="yv:sr-only"
          aria-label={t('audio.progress', 'Playback progress')}
          max={100}
          value={Math.round(state.progress * 100)}
        />
      )}
    </>
  );
}
