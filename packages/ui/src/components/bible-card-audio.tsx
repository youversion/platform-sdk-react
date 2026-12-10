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
import playIcon from './icons/bible-card-play.svg';

export type BibleCardAudioOptions = Readonly<{
  backgroundColor?: string;
  foregroundColor?: string;
  progressColor?: string;
  progressTrackColor?: string;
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
          <span aria-hidden="true" className="yv:relative yv:grid yv:place-items-center">
            {/* A smaller triangle inside the design silhouette also works under image CSP. */}
            <span className="yv:absolute yv:start-[5px] yv:top-[4.5px] yv:h-[6.5px] yv:w-[5.5px] yv:bg-current yv:[clip-path:polygon(0_0,100%_50%,0_100%)]" />
            <span
              className="yv:block yv:bg-current"
              style={{
                width: 15.4176,
                height: 15.4176,
                // The bundled SVG data URL contains attribute quotes.
                maskImage: `url(${JSON.stringify(playIcon)})`,
              }}
            />
          </span>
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
              strokeWidth="2"
              stroke={options.progressTrackColor ?? 'var(--yv-bible-card-audio-track)'}
            />
            <circle
              cx="18"
              cy="18"
              r="17"
              fill="none"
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
