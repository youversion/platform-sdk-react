'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  useAudioBibleClip,
  type AudioBibleReference,
  type AudioBibleSelection,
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
  /** Called when playback pauses, completes, or loses ownership. */
  onStop?: () => void;
}>;

export function BibleCardAudio({
  reference,
  options,
  selection,
  theme,
}: {
  reference: AudioBibleReference;
  options: BibleCardAudioOptions;
  selection?: AudioBibleSelection;
  theme: 'light' | 'dark';
}): React.ReactNode {
  const [supportsHls, setSupportsHls] = useState(false);
  useEffect(() => {
    setSupportsHls(!!document.createElement('audio').canPlayType('application/vnd.apple.mpegurl'));
  }, []);
  const clip = useAudioBibleClip(reference, { enabled: true, supportsHls, select: selection });
  if (!clip) return null;

  return (
    <AudioControl
      key={JSON.stringify([
        reference.versionId,
        reference.passageId,
        clip.url,
        clip.start,
        clip.end,
      ])}
      clip={clip}
      options={options}
      theme={theme}
    />
  );
}

function AudioControl({
  clip,
  options,
  theme,
}: {
  clip: { url: string; start: number; end: number };
  options: BibleCardAudioOptions;
  theme: 'light' | 'dark';
}): React.ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const media = useRef<HTMLAudioElement>(null);
  const session = useRef<ReturnType<typeof createBibleCardPlayback>>(null);
  const callbacks = useRef(options);
  const [state, update] = useState<{ playing: boolean; progress: number | null }>({
    playing: false,
    progress: null,
  });
  const { url, start, end } = clip;

  useEffect(() => {
    callbacks.current = options;
  }, [options]);

  useEffect(() => {
    if (!media.current) return;
    const playback = createBibleCardPlayback(
      media.current,
      { url, start, end },
      update,
      (event) => {
        if (event === 'started' || event === 'resumed') callbacks.current.onStart?.();
        else callbacks.current.onStop?.();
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
    color: options.foregroundColor ?? (options.backgroundColor ? '#fff' : undefined),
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
          <span
            aria-hidden="true"
            className="yv:block yv:bg-current"
            style={{ width: 15.4176, height: 15.4176, maskImage: `url("${playIcon}")` }}
          />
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
              stroke={options.progressTrackColor ?? (theme === 'dark' ? '#4F4D4D' : '#E0DEDE')}
            />
            <circle
              cx="18"
              cy="18"
              r="17"
              fill="none"
              strokeWidth="2"
              stroke={options.progressColor ?? '#F23B22'}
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
