'use client';

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';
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
  const [unavailableRecordingIds, setUnavailableRecordingIds] = useState<string[]>([]);
  const select = useMemo<AudioBibleSelection | undefined>(() => {
    if (!unavailableRecordingIds.length) return selection;
    return (passage, catalog) =>
      (selection?.(passage, catalog) ?? catalog).filter(
        ({ id }) => !unavailableRecordingIds.includes(id),
      );
  }, [selection, unavailableRecordingIds]);
  const { data: clip, loading } = useAudioBibleClip(reference, {
    enabled: true,
    supportsHls,
    select,
  });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreFocus.current || (loading && !clip)) return;
    restoreFocus.current = false;
    const button = buttonRef.current;
    // A fallback can arrive after the user has moved to another control.
    if (button && button.ownerDocument.activeElement === button.ownerDocument.body) {
      button.focus({ preventScroll: true });
    }
  }, [clip, loading]);
  const delayedRetryUsed = useRef(false);
  const hasExcludedRecordings = unavailableRecordingIds.length > 0;
  useEffect(() => {
    // With no clip left, a recording may have failed only because the network
    // dropped. Reconsider every recording once it returns.
    if (clip || !hasExcludedRecordings || typeof window === 'undefined') return;
    const retry = () => {
      delayedRetryUsed.current = false;
      setUnavailableRecordingIds([]);
    };
    // CDN outages need not trigger an online event. Offer one more user-initiated
    // attempt without polling permanently broken sources.
    const timeout =
      !loading && !delayedRetryUsed.current && window.navigator.onLine
        ? window.setTimeout(() => {
            delayedRetryUsed.current = true;
            setUnavailableRecordingIds([]);
          }, 30_000)
        : undefined;
    window.addEventListener('online', retry);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('online', retry);
    };
  }, [clip, hasExcludedRecordings, loading]);
  if (!clip) return null;

  return (
    <AudioControl
      buttonRef={buttonRef}
      clip={clip}
      options={options}
      onUnavailable={(recordingId) => {
        restoreFocus.current = buttonRef.current?.matches(':focus') ?? false;
        setUnavailableRecordingIds((ids) =>
          ids.includes(recordingId) ? ids : [...ids, recordingId],
        );
      }}
    />
  );
}

function AudioControl({
  buttonRef,
  clip,
  options,
  onUnavailable,
}: {
  buttonRef: Ref<HTMLButtonElement>;
  clip: ResolvedAudioBibleClip;
  options: BibleCardAudioOptions;
  onUnavailable: (recordingId: string) => void;
}): React.ReactNode {
  const { t } = useTranslation(undefined, { i18n });
  const media = useRef<HTMLAudioElement>(null);
  const session = useRef<ReturnType<typeof createBibleCardPlayback>>(null);
  const callbacks = useRef({ options, onUnavailable });
  // A refresh can rotate the URL or prefer another narrator mid-verse.
  // Only interrupt playback if the lookup confirmed this source is unavailable.
  const [sessionState, setSessionState] = useState<{
    clip: ResolvedAudioBibleClip;
    progress: number | 'paused';
  } | null>(null);
  const active = sessionState?.clip;
  const progress = sessionState?.progress;
  const playing = progress !== undefined && progress !== 'paused';
  const source = active ?? clip;
  const eligibility = useRef(clip);

  useEffect(() => {
    callbacks.current = { options, onUnavailable };
  }, [options, onUnavailable]);

  useEffect(() => {
    if (!media.current) return;
    const playback = createBibleCardPlayback(
      media.current,
      source,
      (value) => setSessionState(value === null ? null : { clip: source, progress: value }),
      (event) => {
        switch (event) {
          case 'started':
          case 'resumed':
            return callbacks.current.options.onStart?.();
          case 'paused':
          case 'completed':
          case 'stopped':
            return callbacks.current.options.onStop?.();
          case 'unavailable':
            return callbacks.current.onUnavailable(eligibility.current.recordingId);
          default: {
            const _exhaustive: never = event;
            return _exhaustive;
          }
        }
      },
    );
    session.current = playback;
    return () => {
      session.current = null;
      playback.dispose();
    };
  }, [source]);

  useEffect(() => {
    function release() {
      const playback = session.current;
      session.current = null;
      playback?.dispose();
    }
    // Keep the original media position but follow the latest catalog entry
    // for this narrator, even if another narrator later becomes preferred.
    const previous = eligibility.current;
    if (
      !active ||
      previous.recordingId === clip.recordingId ||
      (previous.recordingKey !== undefined && previous.recordingKey === clip.recordingKey)
    ) {
      eligibility.current = clip;
    }
    const { selectionKey, withdrawal } = eligibility.current;
    if (selectionKey !== clip.selectionKey || withdrawal?.aborted) {
      release();
      return;
    }
    withdrawal?.addEventListener('abort', release);
    return () => withdrawal?.removeEventListener('abort', release);
  }, [active, clip]);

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
        ref={buttonRef}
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
          <AudioProgressRing
            progress={progress}
            color={options.progressColor}
            trackColor={options.progressTrackColor}
          />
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

function AudioProgressRing({
  progress,
  color,
  trackColor,
}: {
  progress: number;
  color?: string;
  trackColor?: string;
}): React.ReactNode {
  const circle = {
    cx: 18,
    cy: 18,
    r: 17,
    fill: 'none',
    vectorEffect: 'non-scaling-stroke',
    strokeWidth: 2,
  } as const;
  return (
    <svg className="yv:absolute yv:inset-0 yv:size-full" viewBox="0 0 36 36" aria-hidden="true">
      <circle {...circle} stroke={trackColor ?? 'var(--yv-bible-card-audio-track)'} />
      <circle
        {...circle}
        stroke={color ?? 'var(--yv-bible-card-audio-progress)'}
        pathLength="100"
        strokeDasharray={`${progress} 100`}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}
